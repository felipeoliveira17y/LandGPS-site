import { copyFile, mkdir } from "node:fs/promises";

const output = new URL("../dist/", import.meta.url);
const web = new URL("../web/", import.meta.url);
const leaflet = new URL("../node_modules/leaflet/dist/", import.meta.url);
await mkdir(new URL("images/", output), { recursive: true });

await Promise.all([
  ...["index.html", "app.mjs", "survey.mjs", "styles.css", "field-theme.css", "landmensure.png", "privacy.html", "legal.css"]
    .map(name => copyFile(new URL(name, web), new URL(name, output))),
  ...["leaflet.js", "leaflet.css", "images/layers.png", "images/layers-2x.png", "images/marker-icon.png",
    "images/marker-icon-2x.png", "images/marker-shadow.png"]
    .map(name => copyFile(new URL(name, leaflet), new URL(name, output))),
  copyFile(new URL("../node_modules/leaflet/LICENSE", import.meta.url), new URL("leaflet-LICENSE.txt", output)),
]);
