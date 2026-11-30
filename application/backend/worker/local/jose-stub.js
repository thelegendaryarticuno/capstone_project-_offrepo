// LOCAL TESTS ONLY (see wrangler.jsonc in this folder): the bearer token is taken as the user id.
export const createRemoteJWKSet = () => null;
export const jwtVerify = async (token, _keys, o) => ({ payload: { sub: token, email: `${token}@test.local`, aud: o.audience, auth_time: 0 } });
