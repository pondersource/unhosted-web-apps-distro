<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IUserSession;

/** Session-authenticated storage for the experimental embedded rs.js backend. */
final class HostedStorageController extends Controller {
    private const ARCHIVE = '/bookmarks/archive/';
    private const DOCUMENT = '/^[a-f0-9]{32}$/D';
    private const LIMIT = 2 * 1024 * 1024;

    public function __construct(
        IRequest $request,
        private IUserSession $session,
        private IRootFolder $root,
        private IConfig $config,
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
            $folder = $this->root->getUserFolder($user->getUID());
            // Share the same folder layout as the optional Nextcloud remoteStorage app.
            $storageRoot = $this->config->getAppValue('remotestorage', 'storage_root', 'remoteStorage');
            foreach (explode('/', trim($storageRoot, '/')) as $part) {
                $folder = $this->subfolder($folder, $part, $method === 'PUT');
            }
            $folder = $this->subfolder($folder, 'bookmarks', $method === 'PUT');
            $folder = $this->subfolder($folder, 'archive', $method === 'PUT');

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
        }
    }

    private function subfolder(Folder $parent, string $name, bool $create): Folder {
        if ($name === '' || $name === '.' || $name === '..') {
            throw new NotPermittedException();
        }
        if ($create && !$parent->nodeExists($name)) {
            try {
                return $parent->newFolder($name);
            } catch (NotPermittedException $error) {
                if (!$parent->nodeExists($name)) {
                    throw $error;
                }
            }
        }
        $node = $parent->get($name);
        if (!$node instanceof Folder) {
            throw new NotPermittedException();
        }
        return $node;
    }
}
