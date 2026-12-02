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
    private const DOCUMENT = '/^[a-f0-9]{32}$/D';
    private const LIMIT = 2 * 1024 * 1024;
    private const LEGACY_PREFIX = 'webmarks-bookmark/v1:';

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
    public function request(
        string $app,
        string $method = '',
        string $path = '',
        ?string $body = null,
        bool $includeBodies = false,
        ?string $mode = null,
        ?string $fileGrant = null,
        ?string $subject = null,
    ): JSONResponse {
        $user = $this->session->getUser();
        if ($user === null) {
            return new JSONResponse(['error' => 'Sign in to open this app.'], 401);
        }
        $catalog = json_decode(file_get_contents(__DIR__ . '/../../appinfo/catalog.json'), true, 512, JSON_THROW_ON_ERROR);
        if (!array_filter($catalog, static fn (array $entry): bool => $entry['id'] === $app && $entry['enabled'])) {
            return new JSONResponse(['error' => 'This app is unavailable.'], 404);
        }
        $uid = $user->getUID();
        $storageId = hash('sha256', $uid . "\0" . $app);
        if ($fileGrant !== null) {
            return $this->fileGrant($app, $storageId, $fileGrant, $subject);
        }

        $category = $app === 'webmarks' ? 'bookmarks' : $app;
        $collection = $app === 'webmarks' ? 'archive' : 'records';
        $prefix = '/' . $category . '/' . $collection . '/';
        if (!str_starts_with($path, $prefix)) {
            return new JSONResponse(['error' => 'This path is outside the app storage scope.'], 403);
        }
        if (!in_array($method, ['GET', 'PUT', 'DELETE'], true)) {
            return new JSONResponse(['error' => 'Unsupported storage method.'], 405);
        }
        $name = substr($path, strlen($prefix));
        if (($name === '' && $method !== 'GET') || ($name !== '' && !preg_match(self::DOCUMENT, $name))) {
            return new JSONResponse(['error' => 'Invalid document path.'], 400);
        }
        if (($includeBodies && ($collection !== 'records' || $name !== ''))
            || ($mode !== null && ($method !== 'PUT' || !in_array($mode, ['create', 'update'], true)))) {
            return new JSONResponse(['error' => 'Invalid storage request options.'], 400);
        }
        if ($method === 'PUT') {
            if ($body === null || strlen($body) > self::LIMIT) {
                return new JSONResponse(['error' => 'Document data is missing or exceeds 2 MB.'], 400);
            }
            $document = json_decode($body);
            if (!is_object($document) || ($app === 'webmarks' && ($document->id ?? null) !== $name)) {
                return new JSONResponse(['error' => 'Invalid document.'], 400);
            }
        }

        try {
            $home = $this->root->getUserFolder($uid);
            $this->importLegacy($storageId, $home, $category, $collection);
            $folder = $this->documentFolder($home, $category, $collection, $method === 'PUT' && $mode !== 'update');
            if ($name === '') {
                return $this->listDocuments($folder, $includeBodies);
            }
            if ($method === 'GET') {
                $file = $this->document($folder, $name);
                return new JSONResponse([
                    'statusCode' => 200,
                    'body' => $this->readDocument($file),
                    'contentType' => 'application/json; charset=UTF-8',
                    'revision' => $file->getEtag(),
                ]);
            }

            $lock = 'unhosted_web_apps/document/' . hash('sha256', $storageId . $path);
            $this->locks->acquireLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
            try {
                $exists = $folder->nodeExists($name);
                if ($method === 'PUT') {
                    if ($mode === 'create' && $exists) {
                        return new JSONResponse(['error' => 'This item already exists.'], 409);
                    }
                    if (!$exists && $mode !== 'update') {
                        $file = $folder->newFile($name, $body);
                        return new JSONResponse(['statusCode' => 201, 'revision' => $file->getEtag()]);
                    }
                    $file = $this->document($folder, $name);
                    $file->putContent($body);
                    return new JSONResponse(['statusCode' => 200, 'revision' => $file->getEtag()]);
                }
                $this->document($folder, $name)->delete();
                return new JSONResponse(['statusCode' => 200]);
            } finally {
                $this->locks->releaseLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
            }
        } catch (NotFoundException) {
            return new JSONResponse(['statusCode' => 404]);
        } catch (NotPermittedException) {
            return new JSONResponse(['error' => 'Nextcloud could not access this document.'], 403);
        } catch (LockedException) {
            return new JSONResponse(['error' => 'This app’s data is being updated. Try again shortly.'], 423);
        } catch (\LengthException) {
            return new JSONResponse(['error' => 'This document exceeds 2 MB.'], 413);
        } catch (\JsonException) {
            return new JSONResponse(['error' => 'An app record contains invalid JSON.'], 422);
        }
    }

    private function fileGrant(string $app, string $storageId, string $action, ?string $subject): JSONResponse {
        if (!in_array($app, ['sharesome', 'inbox-rs'], true)) {
            return new JSONResponse(['error' => 'This app cannot keep file grants.'], 403);
        }
        if (!in_array($action, ['grant', 'check'], true) || $subject === null
            || !preg_match('/^nextcloud-file:([1-9][0-9]*)$/D', $subject, $matches)) {
            return new JSONResponse(['error' => 'Invalid file grant.'], 400);
        }
        try {
            $folder = $this->appData->getFolder($storageId);
        } catch (NotFoundException) {
            if ($action === 'check') {
                return new JSONResponse(['granted' => false]);
            }
            try {
                $folder = $this->appData->newFolder($storageId);
            } catch (NotPermittedException) {
                $folder = $this->appData->getFolder($storageId);
            }
        }
        $grant = 'grant-' . $matches[1];
        if ($action === 'grant' && !$folder->fileExists($grant)) {
            $folder->newFile($grant, '');
        }
        return new JSONResponse(['granted' => $folder->fileExists($grant)]);
    }

    private function listDocuments(Folder $folder, bool $includeBodies): JSONResponse {
        $items = [];
        foreach ($folder->getDirectoryListing() as $file) {
            if (!$file instanceof File || !preg_match(self::DOCUMENT, $file->getName())) {
                continue;
            }
            $items[$file->getName()] = $includeBodies
                ? ['id' => $file->getName(), 'props' => json_decode($this->readDocument($file), false, 512, JSON_THROW_ON_ERROR)]
                : ['ETag' => $file->getEtag()];
        }
        ksort($items, SORT_STRING);
        return new JSONResponse([
            'statusCode' => 200,
            'body' => $includeBodies ? array_values($items) : (object)$items,
            'revision' => $folder->getEtag(),
        ]);
    }

    private function document(Folder $folder, string $name): File {
        $file = $folder->get($name);
        if (!$file instanceof File) {
            throw new NotPermittedException();
        }
        return $file;
    }

    private function readDocument(File $file): string {
        if ($file->getSize() > self::LIMIT) {
            throw new \LengthException();
        }
        return $file->getContent();
    }

    private function documentFolder(Folder $home, string $category, string $collection, bool $create): Folder {
        $folder = $home;
        foreach (['remoteStorage', $category, $collection] as $name) {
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

    private function importLegacy(string $storageId, Folder $home, string $category, string $collection): void {
        $marker = $category === 'bookmarks' ? 'webmarks-rs-import-v1' : 'rs-import-v1';
        try {
            $legacy = $this->appData->getFolder($storageId);
        } catch (NotFoundException) {
            return;
        }
        if ($legacy->fileExists($marker)) {
            return;
        }

        $lock = 'unhosted_web_apps/import/' . $storageId;
        $this->locks->acquireLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
        try {
            if ($legacy->fileExists($marker)) {
                return;
            }
            $archive = null;
            foreach ($legacy->getDirectoryListing() as $row) {
                if (!preg_match(self::DOCUMENT, $row->getName())) {
                    continue;
                }
                $id = $row->getName();
                $body = $row->getContent();
                if ($category === 'bookmarks') {
                    $bookmark = $this->legacyBookmark($body);
                    if ($bookmark === null) {
                        continue;
                    }
                    $id = $bookmark['id'];
                    $body = json_encode($bookmark, JSON_THROW_ON_ERROR);
                }
                $archive ??= $this->documentFolder($home, $category, $collection, true);
                if (!$archive->nodeExists($id)) {
                    $archive->newFile($id, $body);
                }
            }
            $legacy->newFile($marker, '');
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
