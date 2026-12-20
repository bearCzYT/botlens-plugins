'use strict';
const fs = require('fs');
const path = require('path');

exports.activate = function activate(ctx) {
  ctx.exporters.register({
    id: 'pdf', label: 'PDF file (in recording folder)',
    async run(input) {
      const { BrowserWindow } = require('electron');
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
      try {
        await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(input.html));
        const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } });
        const file = path.join(input.dir, `export-${input.templateName.replace(/[^\w.-]+/g, '_')}.pdf`);
        fs.writeFileSync(file, pdf);
        return { message: `Saved ${path.basename(file)}`, file };
      } finally { win.destroy(); }
    },
  });
};
