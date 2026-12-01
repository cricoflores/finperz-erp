export function tienePrefijoDeAsistente(token: string) {
  return token.startsWith('fzia_');
}

export function esCredencialAsistente(token: string | undefined): token is string {
  return token !== undefined && /^fzia_[A-Za-z0-9_-]{43}$/.test(token);
}
