const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

module.exports = function load(file, dependencies = {}, env = {}, extras = {}) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports,
    require: name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('@/')) {
        const base = path.join('src', name.slice(2));
        const resolved = [base + '.ts', base + '.tsx', path.join(base, 'index.ts')].find(file => fs.existsSync(file));
        if (!resolved) throw new Error(`Unable to resolve test module: ${name}`);
        return module.exports(resolved, dependencies, env, extras);
      }
      return require(name);
    },
    process: { env }, Buffer, URL, URLSearchParams, AbortSignal, Response, Request, console, ...extras,
  }, { filename: file });
  return exports;
};
