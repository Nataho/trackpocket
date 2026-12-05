import { createReadStream, existsSync } from 'node:fs';
import { Router } from 'express';
import { setFlash } from '../flash.js';
import { deletePhoto, getPhoto, photoAbsolutePath } from '../services/photos.js';
import { ValidationError } from '../validation.js';

export function photosRouter({ db, config }) {
  const router = Router();

  router.get('/photos/:id', (req, res, next) => {
    const photo = getPhoto(db, Number(req.params.id));
    if (!photo) return next(new ValidationError('That photo does not exist.', 404));
    const absolute = photoAbsolutePath(config.uploadsDir, photo.file);
    if (!absolute || !existsSync(absolute)) {
      return next(new ValidationError('That photo file is missing.', 404));
    }
    const extension = photo.file.split('.').pop() || 'jpg';
    const filename = `trackpocket-${photo.id}.${extension}`;
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Content-Length', String(photo.bytes));
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader(
      'Content-Disposition',
      req.query.download === '1' ? `attachment; filename="${filename}"` : `inline; filename="${filename}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const stream = createReadStream(absolute);
    stream.on('error', next);
    stream.pipe(res);
  });

  router.post('/photos/:id/delete', (req, res, next) => {
    try {
      const photo = deletePhoto(db, Number(req.params.id), config.uploadsDir);
      setFlash(res, 'Photo removed.');
      res.redirect(`/records/${photo.record_id}`);
    } catch (error) {
      if (error instanceof ValidationError) {
        setFlash(res, error.message, 'error');
        return res.redirect(req.get('referer') || '/records');
      }
      next(error);
    }
  });

  return router;
}
