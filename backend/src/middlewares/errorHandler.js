export function errorHandler(err, _req, res, _next) {
  const status = err.status || 500;
  const payload = {
    error: err.message || 'Internal Server Error',
    code: err.code || (status === 500 ? 'INTERNAL_ERROR' : 'ERROR'),
  };
  if (err.details) payload.details = err.details;
  if (status >= 500) {
    console.error('[ErrorHandler]', err);
  }
  res.status(status).json(payload);
}

export function notFoundHandler(_req, res) {
  res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
}
