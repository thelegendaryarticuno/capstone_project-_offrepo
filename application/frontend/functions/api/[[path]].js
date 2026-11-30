// Pages -> backend Worker over a service binding, so the browser stays same-origin (/api/...).
export const onRequest = ({ request, env }) => env.API.fetch(request);
