<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\IRequest;
use OCP\IUserSession;

final class StorageController extends Controller {
    public function __construct(
        IRequest $request,
        private IUserSession $userSession,
        private IAppData $appData,
    ) {
        parent::__construct('unhosted_web_apps', $request);
    }

    #[NoAdminRequired]
    public function request(string $app, string $operation, ?string $id = null, ?array $props = null): JSONResponse {
        $user = $this->userSession->getUser();
        if ($user === null) {
            return new JSONResponse(['error' => 'Sign in to open this app.'], Http::STATUS_UNAUTHORIZED);
        }

        $catalog = json_decode(file_get_contents(__DIR__ . '/../../appinfo/catalog.json'), true, 512, JSON_THROW_ON_ERROR);
        if (!array_filter($catalog, static fn (array $entry): bool => $entry['id'] === $app && $entry['enabled'])) {
            return new JSONResponse(['error' => 'This app is unavailable.'], Http::STATUS_NOT_FOUND);
        }

        $folderName = hash('sha256', $user->getUID() . "\0" . $app);
        try {
            $folder = $this->appData->getFolder($folderName);
        } catch (NotFoundException) {
            try {
                $folder = $this->appData->newFolder($folderName);
            } catch (\OCP\Files\NotPermittedException $error) {
                $folder = $this->appData->getFolder($folderName);
            }
        }

        if ($operation === 'grant-file' || $operation === 'check-file') {
            if ($id === null || !preg_match('/^nextcloud-file:[1-9][0-9]*$/D', $id)) {
                return new JSONResponse(['error' => 'Invalid file reference.'], Http::STATUS_BAD_REQUEST);
            }
            $grant = 'grant-' . substr($id, strlen('nextcloud-file:'));
            if ($operation === 'grant-file' && !$folder->fileExists($grant)) {
                $folder->newFile($grant, '');
            }
            return new JSONResponse(['result' => $folder->fileExists($grant)]);
        }

        if ($operation === 'list') {
            $rows = [];
            foreach ($folder->getDirectoryListing() as $file) {
                $id = $file->getName();
                if (preg_match('/^[a-f0-9]{32}$/D', $id)) {
                    $rows[] = ['id' => $id, 'props' => json_decode($file->getContent(), true, 512, JSON_THROW_ON_ERROR)];
                }
            }
            return new JSONResponse(['result' => $rows]);
        }

        if ($operation === 'create' || $operation === 'save') {
            $json = json_encode((object)$props, JSON_THROW_ON_ERROR);
            if (strlen($json) > 2 * 1024 * 1024) {
                return new JSONResponse(['error' => 'This item exceeds the 2 MB limit.'], Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
            }
        }

        if ($operation === 'create') {
            $id = bin2hex(random_bytes(16));
            $folder->newFile($id, $json);
            return new JSONResponse(['result' => ['id' => $id, 'props' => $props]]);
        }

        if (($operation !== 'save' && $operation !== 'destroy') || $id === null || !preg_match('/^[a-f0-9]{32}$/D', $id)) {
            return new JSONResponse(['error' => 'Invalid storage operation.'], Http::STATUS_BAD_REQUEST);
        }

        try {
            $file = $folder->getFile($id);
            if ($operation === 'save') {
                $file->putContent($json);
            } else {
                $file->delete();
            }
        } catch (NotFoundException) {
            if ($operation === 'save') {
                return new JSONResponse(['error' => 'The item no longer exists.'], Http::STATUS_NOT_FOUND);
            }
        }
        return new JSONResponse(['result' => null]);
    }
}
