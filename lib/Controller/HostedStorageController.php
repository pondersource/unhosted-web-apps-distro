<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IAppData;
use OCP\Files\IRootFolder;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\IRequest;
use OCP\IUserSession;
use OCP\Lock\ILockingProvider;
use OCP\Lock\LockedException;

/** Session-authenticated storage for the embedded rs.js backend. */
final class HostedStorageController extends Controller {
    private const ARCHIVE = '/bookmarks/archive/';
    private const DOCUMENT = '/^[a-f0-9]{32}$/D';
    private const LIMIT = 2 * 1024 * 1024;
    private const LEGACY_PREFIX = 'webmarks-bookmark/v1:';
    private const IMPORT_MARKER = 'webmarks-rs-import-v1';

    public function __construct(
        IRequest $request,
        private IUserSession $session,
        private IRootFolder $root,
        private IAppData $appData,
        private ILockingProvider $locks,
    ) {
        parent::__construct('unhosted_web_apps', $request);
    }

    #[NoAdminRequired]
    public function request(string $app, string $method, string $path, ?string $body = null): JSONResponse {
        $user = $this->session->getUser();
        if ($user === null) {
            return new JSONResponse(['error' => 'Sign in to open this app.'], 401);
        }
        if ($app !== 'webmarks' || !str_starts_with($path, self::ARCHIVE)) {
            return new JSONResponse(['error' => 'This path is outside the app storage scope.'], 403);
        }

        $name = substr($path, strlen(self::ARCHIVE));
        if (($name === '' && $method !== 'GET') || ($name !== '' && !preg_match(self::DOCUMENT, $name))) {
            return new JSONResponse(['error' => 'Invalid bookmark path.'], 400);
        }
        if (!in_array($method, ['GET', 'PUT', 'DELETE'], true)) {
            return new JSONResponse(['error' => 'Unsupported storage method.'], 405);
        }
        if ($method === 'PUT') {
            if ($body === null || strlen($body) > self::LIMIT) {
                return new JSONResponse(['error' => 'Bookmark data is missing or exceeds 2 MB.'], 400);
            }
            $document = json_decode($body);
            if (!is_object($document) || ($document->id ?? null) !== $name) {
                return new JSONResponse(['error' => 'Invalid bookmark document.'], 400);
            }
        }

        try {
            $uid = $user->getUID();
            $home = $this->root->getUserFolder($uid);
            $this->importLegacyBookmarks($uid, $home);
            $folder = $this->archive($home, $method === 'PUT');

            if ($name === '') {
                $items = [];
                foreach ($folder->getDirectoryListing() as $file) {
                    if ($file instanceof File && preg_match(self::DOCUMENT, $file->getName())) {
                        $items[$file->getName()] = ['ETag' => $file->getEtag()];
                    }
                }
                return new JSONResponse(['statusCode' => 200, 'body' => (object)$items, 'revision' => $folder->getEtag()]);
            }

            if ($method === 'PUT' && !$folder->nodeExists($name)) {
                try {
                    $file = $folder->newFile($name, $body);
                    return new JSONResponse(['statusCode' => 201, 'revision' => $file->getEtag()]);
                } catch (NotPermittedException $error) {
                    if (!$folder->nodeExists($name)) {
                        throw $error;
                    }
                }
            }
            $file = $folder->get($name);
            if (!$file instanceof File) {
                return new JSONResponse(['error' => 'This bookmark path is a folder.'], 409);
            }
            if ($method === 'PUT') {
                $file->putContent($body);
            } elseif ($method === 'DELETE') {
                $file->delete();
                return new JSONResponse(['statusCode' => 200]);
            } else {
                if ($file->getSize() > self::LIMIT) {
                    return new JSONResponse(['error' => 'This bookmark exceeds 2 MB.'], 413);
                }
                return new JSONResponse([
                    'statusCode' => 200,
                    'body' => $file->getContent(),
                    'contentType' => 'application/json; charset=UTF-8',
                    'revision' => $file->getEtag(),
                ]);
            }
            return new JSONResponse(['statusCode' => 200, 'revision' => $file->getEtag()]);
        } catch (NotFoundException) {
            return new JSONResponse(['statusCode' => 404]);
        } catch (NotPermittedException) {
            return new JSONResponse(['error' => 'Nextcloud could not access this bookmark.'], 403);
        } catch (LockedException) {
            return new JSONResponse(['error' => 'Bookmarks are being updated. Try again shortly.'], 423);
        }
    }

    private function archive(Folder $home, bool $create): Folder {
        $folder = $home;
        foreach (['remoteStorage', 'bookmarks', 'archive'] as $name) {
            if ($create && !$folder->nodeExists($name)) {
                try {
                    $folder = $folder->newFolder($name);
                    continue;
                } catch (NotPermittedException $error) {
                    if (!$folder->nodeExists($name)) {
                        throw $error;
                    }
                }
            }
            $node = $folder->get($name);
            if (!$node instanceof Folder) {
                throw new NotPermittedException();
            }
            $folder = $node;
        }
        return $folder;
    }

    private function importLegacyBookmarks(string $uid, Folder $home): void {
        $legacyId = hash('sha256', $uid . "\0webmarks");
        try {
            $legacy = $this->appData->getFolder($legacyId);
        } catch (NotFoundException) {
            return;
        }
        if ($legacy->fileExists(self::IMPORT_MARKER)) {
            return;
        }

        $lock = 'unhosted_web_apps/webmarks/' . $legacyId;
        $this->locks->acquireLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
        try {
            if ($legacy->fileExists(self::IMPORT_MARKER)) {
                return;
            }
            $archive = null;
            foreach ($legacy->getDirectoryListing() as $row) {
                if (!preg_match(self::DOCUMENT, $row->getName())) {
                    continue;
                }
                $bookmark = $this->legacyBookmark($row->getContent());
                if ($bookmark === null) {
                    continue;
                }
                $archive ??= $this->archive($home, true);
                if (!$archive->nodeExists($bookmark['id'])) {
                    $archive->newFile($bookmark['id'], json_encode($bookmark, JSON_THROW_ON_ERROR));
                }
            }
            $legacy->newFile(self::IMPORT_MARKER, '');
        } finally {
            $this->locks->releaseLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
        }
    }

    private function legacyBookmark(string $row): ?array {
        $props = json_decode($row, true);
        $title = $props['https://atomicdata.dev/properties/name'] ?? null;
        $raw = $props['https://atomicdata.dev/properties/description'] ?? null;
        if (!is_string($title) || !is_string($raw) || !str_starts_with($raw, self::LEGACY_PREFIX)) {
            return null;
        }
        $document = json_decode(substr($raw, strlen(self::LEGACY_PREFIX)), true);
        $url = $document['url'] ?? null;
        if (!is_string($url) || !preg_match('~^https?://~i', $url)) {
            return null;
        }
        $document['@context'] = 'http://remotestorage.io/spec/modules/bookmarks/archive-bookmark';
        $document['title'] = $title;
        $document['id'] = md5($url);
        return $document;
    }
}
