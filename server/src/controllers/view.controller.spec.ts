import request from 'supertest';
import { ViewController } from 'src/controllers/view.controller.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { ViewService } from 'src/services/view.service.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(ViewController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(ViewService);
  const storageTemplateService = mockBaseService(StorageTemplateService);

  beforeAll(async () => {
    ctx = await controllerSetup(ViewController, [
      { provide: ViewService, useValue: service },
      { provide: StorageTemplateService, useValue: storageTemplateService },
    ]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    storageTemplateService.resetAllMocks();
    ctx.reset();
  });

  describe('GET /view/folder/move', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).get('/view/folder/move');
      expect(ctx.authenticate).toHaveBeenCalled();
    });

    it('should require a valid destination', async () => {
      const { status } = await request(ctx.getHttpServer()).get('/view/folder/move').query({ from: 'a', to: '' });
      expect(status).toBe(400);
      expect(storageTemplateService.getOwnPhotoFolderMovePreview).not.toHaveBeenCalled();
    });
  });

  describe('POST /view/folder/move', () => {
    const before = new Date().toISOString();

    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).post('/view/folder/move').send({ from: 'a', to: 'b', before });
      expect(ctx.authenticate).toHaveBeenCalled();
    });

    it('should never take another account as the owner', async () => {
      await request(ctx.getHttpServer())
        .post('/view/folder/move')
        .send({ from: 'a', to: 'b', before, user: 'someone@example.com' });

      expect(storageTemplateService.moveOwnPhotoFolderBatch).toHaveBeenCalledWith(undefined, {
        from: 'a',
        to: 'b',
        before,
        afterId: undefined,
      });
    });

    it('should require a valid folder path', async () => {
      const { status } = await request(ctx.getHttpServer())
        .post('/view/folder/move')
        .send({ from: 'a', to: 'b/../c?', before });
      expect(status).toBe(400);
    });
  });
});
