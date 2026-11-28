<?php

declare(strict_types=1);

namespace OCA\UnhostedWebApps\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;

final class PageController extends Controller {
    public function __construct(IRequest $request) {
        parent::__construct('unhosted_web_apps', $request);
    }

    #[NoAdminRequired]
    #[NoCSRFRequired]
    public function index(): TemplateResponse {
        $catalog = json_decode(file_get_contents(__DIR__ . '/../../appinfo/catalog.json'), true, 512, JSON_THROW_ON_ERROR);
        return new TemplateResponse('unhosted_web_apps', 'index', ['catalog' => $catalog]);
    }
}
