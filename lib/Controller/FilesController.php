<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Constants;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUserSession;
use OCP\Share\IManager;
use OCP\Share\IShare;

final class FilesController extends Controller {
    private const SHARE_LABEL = 'Ponder Source Unhosted Web Apps Distro';

    public function __construct(
        IRequest $request,
        private IUserSession $userSession,
        private IRootFolder $rootFolder,
        private IManager $shares,
        private IURLGenerator $urls,
    ) {
        parent::__construct('unhosted_web_apps', $request);
    }

    #[NoAdminRequired]
    public function request(string $operation, ?int $id = null): JSONResponse {
        $user = $this->userSession->getUser();
        if ($user === null) {
            return new JSONResponse(['error' => 'Sign in to use Nextcloud Files.'], Http::STATUS_UNAUTHORIZED);
        }
        $uid = $user->getUID();
        $root = $this->rootFolder->getUserFolder($uid);
        $node = $id === null || $id === $root->getId() ? $root : ($root->getById($id)[0] ?? null);
        if ($node === null) {
            return new JSONResponse(['error' => 'The file or folder could not be found.'], Http::STATUS_NOT_FOUND);
        }

        if ($operation === 'children' && $node instanceof Folder) {
            return new JSONResponse(['result' => array_map(
                fn (Node $child): array => $this->describe($child, $node->getId()),
                $node->getDirectoryListing(),
            )]);
        }

        if ($operation === 'upload' && $node instanceof Folder) {
            $upload = $this->request->getUploadedFile('file');
            $name = $upload['name'] ?? '';
            if (($upload['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || $name === ''
                || str_contains($name, '/') || str_contains($name, "\\") || $node->nodeExists($name)) {
                return new JSONResponse(['error' => 'Choose a file with an unused name.'], Http::STATUS_BAD_REQUEST);
            }
            $stream = fopen($upload['tmp_name'], 'rb');
            if ($stream === false) {
                return new JSONResponse(['error' => 'Could not read the upload.'], Http::STATUS_BAD_REQUEST);
            }
            try {
                $file = $node->newFile($name, $stream);
                return new JSONResponse(['result' => $this->describe($file, $node->getId())]);
            } finally {
                if (is_resource($stream)) {
                    fclose($stream);
                }
            }
        }

        $data = $this->describe($node, $node->getId() === $root->getId() ? null : $node->getParent()->getId());
        if ($operation === 'describe') {
            return new JSONResponse(['result' => $data]);
        }
        if (!$node instanceof File || !in_array($operation, ['share-status', 'share-create', 'share-remove'], true)) {
            return new JSONResponse(['error' => 'Invalid file operation.'], Http::STATUS_BAD_REQUEST);
        }

        try {
            $links = array_filter(
                $this->shares->getSharesBy($uid, IShare::TYPE_LINK, $node, false, -1, 0, false),
                static fn (IShare $share): bool => $share->getLabel() === self::SHARE_LABEL,
            );
            $now = new \DateTime();
            $valid = array_filter($links, static fn (IShare $share): bool =>
                $share->getExpirationDate() === null || $share->getExpirationDate() > $now);
            $link = current($valid);
            if ($operation === 'share-create' && !$link) {
                $requested = $this->shares->newShare();
                $requested->setNode($node);
                $requested->setShareType(IShare::TYPE_LINK);
                $requested->setPermissions(Constants::PERMISSION_READ);
                $requested->setSharedBy($uid);
                $requested->setLabel(self::SHARE_LABEL);
                $link = $this->shares->createShare($requested);
            } elseif ($operation === 'share-remove') {
                foreach ($links as $existing) {
                    $this->shares->deleteShare($existing);
                }
                $link = null;
            }
            if ($link) {
                $data['publicUrl'] = $this->urls->linkToRouteAbsolute('files_sharing.share.showShare', ['token' => $link->getToken()]);
            }
        } catch (\Exception $error) {
            return new JSONResponse(['error' => 'Nextcloud could not complete this public link operation. Check the server’s sharing policy.'], Http::STATUS_FORBIDDEN);
        }

        return new JSONResponse(['result' => $data]);
    }

    private function describe(Node $node, ?int $parent): array {
        return [
            'id' => $node->getId(),
            'parent' => $parent,
            'name' => $node->getName(),
            'folder' => $node instanceof Folder,
            'mime' => $node instanceof File ? $node->getMimetype() : 'httpd/unix-directory',
            'modified' => $node->getMTime(),
            'size' => $node->getSize(),
        ];
    }
}
