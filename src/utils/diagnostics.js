const codes = new Set([
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE',
  'EADDRINUSE', 'ENOENT', 'EACCES', 'SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_FULL',
  'SQLITE_CONSTRAINT', 'SQLITE_ERROR', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
]);

export function diagnostic(operation, error) {
  const code = [error?.code, error?.cause?.code].find(value => codes.has(value));
  const status = Number(error?.response?.error_code ?? error?.status);
  const timeout = error?.name === 'TimeoutError' || /timed out|timeout/i.test(String(error?.message || ''));
  const reason = code || (timeout ? 'TIMEOUT' : 'ERROR');
  const http = Number.isInteger(status) && status >= 400 && status <= 599 ? ' HTTP ' + status : '';
  return new Date().toISOString() + ' [' + operation + '] ' + reason + http;
}

export function logFailure(operation, error) {
  console.error(diagnostic(operation, error));
}
