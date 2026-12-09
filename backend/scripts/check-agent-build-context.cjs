'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function checkAgentBuildContext(root, dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8')) {
  const stageStart = dockerfile.match(/^FROM[^\r\n]+ AS agent-build\r?\n/im);
  const stage = stageStart && dockerfile.slice(stageStart.index + stageStart[0].length).split(/^FROM /im)[0];
  if (!stage || !stage.includes('RUN npm run build')) throw new Error('Cannot locate agent-build bundling step');
  const copies = [...stage.split('RUN npm run build')[0].matchAll(/^COPY\s+(\S+)\s+(\/usr\/src\/app\/\S+)\s*$/gm)]
    .map(([, source, destination]) => ({ source, destination }));
  const agentRoot = path.join(root, 'agent');
  const visited = new Set();
  const shared = new Set();
  const insideAgent = file => file.startsWith(agentRoot + path.sep);

  function visit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const imports = ts.preProcessFile(fs.readFileSync(file, 'utf8'), true, true).importedFiles;
    for (const { fileName: name } of imports) {
      if (!name.startsWith('.')) continue;
      const requested = path.resolve(path.dirname(file), name);
      const resolved = ts.resolveModuleName(name, file, { allowJs: true }, ts.sys).resolvedModule?.resolvedFileName;
      // Internal generated files are created by the agent's own build pipeline.
      if (!resolved) {
        if (insideAgent(requested)) continue;
        throw new Error(`Unresolved shared agent import: ${path.relative(root, file)} -> ${name}`);
      }
      const dependency = path.resolve(resolved);
      if (insideAgent(dependency)) continue;
      const relative = path.relative(root, dependency).split(path.sep).join('/');
      const destination = `/usr/src/app/${relative}`;
      const copied = copies.some(copy => {
        const source = path.resolve(root, copy.source);
        if (fs.statSync(source).isDirectory()) {
          return dependency.startsWith(source + path.sep) &&
            path.posix.join(copy.destination, path.relative(source, dependency).split(path.sep).join('/')) === destination;
        }
        return source === dependency && copy.destination === destination;
      });
      if (!copied) throw new Error(`agent-build is missing COPY for ${relative} (imported by ${path.relative(root, file)})`);
      shared.add(relative);
      visit(dependency);
    }
  }
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.[cm]?[jt]sx?$/.test(entry.name)) visit(file);
    }
  }
  for (const directory of ['src', 'backend']) walk(path.join(agentRoot, directory));
  return [...shared].sort();
}

module.exports = { checkAgentBuildContext };
if (require.main === module) {
  try {
    const shared = checkAgentBuildContext(path.resolve(__dirname, '..'));
    console.log(`AGENT_BUILD_CONTEXT_OK: ${shared.length} shared source files available`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
