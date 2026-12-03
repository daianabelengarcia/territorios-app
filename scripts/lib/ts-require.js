/**
 * Permite hacer require() de los .ts de src/ desde Node (sin dependencias
 * extra): transpila con el TypeScript del proyecto a CommonJS al vuelo.
 */
const fs = require('fs');
const ts = require('typescript');

require.extensions['.ts'] = function (module, filename) {
  const src = fs.readFileSync(filename, 'utf8');
  const out = ts.transpileModule(src, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  module._compile(out.outputText, filename);
};
