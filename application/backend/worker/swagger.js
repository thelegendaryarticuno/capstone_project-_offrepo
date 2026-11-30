// swagger-ui-express reads its assets from disk, which Workers lack: load the same UI from a CDN.
const CDN = "https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/5.17.14";
export default {
  serve: [],
  setup: () => (_req, res) => res.type("html").send(`<!doctype html><meta charset="utf-8"><title>SPRPA API docs</title>
<link rel="stylesheet" href="${CDN}/swagger-ui.min.css"><div id="ui"></div>
<script src="${CDN}/swagger-ui-bundle.min.js"></script><script>SwaggerUIBundle({url:"/openapi.json",dom_id:"#ui"})</script>`),
};
