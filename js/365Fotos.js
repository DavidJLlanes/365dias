// 365Fotos.es · Widget para Scriptable
// VSCode y Scriptable pueden abrir este fichero como JavaScript.
const site = 'https://365fotos.es';
const widget = new ListWidget();
widget.backgroundColor = new Color('#0b0b0a');
widget.setPadding(12, 14, 12, 14);
widget.url = site;
const fm = FileManager.local();
const file = fm.joinPath(fm.documentsDirectory(), '365Fotos-ultima.json');
const picture = fm.joinPath(fm.documentsDirectory(), '365Fotos-ultima.jpg');
let photo;
try {
  const request = new Request(site + '/api/ultima');
  request.timeoutInterval = 10;
  photo = (await request.loadJSON()).photo;
  if (photo) {
    const source = new Request(site + photo.image);
    source.timeoutInterval = 15;
    const image = await source.loadImage();
    fm.writeImage(picture, image);
    fm.writeString(file, JSON.stringify(photo));
    widget.backgroundImage = image;
  } else {
    if (fm.fileExists(file)) fm.remove(file);
    if (fm.fileExists(picture)) fm.remove(picture);
  }
} catch {
  photo = null;
  if (fm.fileExists(file) && fm.fileExists(picture)) {
    photo = JSON.parse(fm.readString(file));
    widget.backgroundImage = fm.readImage(picture);
  }
}
if (photo) widget.url = site + photo.url;
const shade = new LinearGradient();
shade.colors = [new Color('#000000', 0.06), new Color('#000000', 0.02), new Color('#000000', 0.88)];
shade.locations = [0, 0.48, 1];
shade.startPoint = new Point(0.5, 0);
shade.endPoint = new Point(0.5, 1);
widget.backgroundGradient = shade;
widget.addSpacer();
const title = widget.addText('365Fotos.es');
title.font = Font.semiboldSystemFont(17);
title.textColor = Color.white();
const date = widget.addText(photo ? photo.label + ' · ' + photo.year : 'Una foto cada día');
date.font = Font.systemFont(11);
date.textColor = Color.white();
date.minimumScaleFactor = 0.65;
date.lineLimit = 1;
widget.refreshAfterDate = new Date(Date.now() + 60 * 60 * 1000);
if (!config.runsInWidget) await widget.presentSmall();
Script.setWidget(widget);
Script.complete();
