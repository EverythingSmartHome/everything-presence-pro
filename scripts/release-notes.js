const fs = require('node:fs');
const path = require('node:path');

// All Pro variants share one radar pair and one set of release notes.
function releaseSummary(version, dir = path.join(__dirname, '..', 'release-notes')) {
  const file = path.join(dir, version + '.md');
  if (!fs.existsSync(file)) return null;

  const [heading, intro] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n\s*\r?\n/);
  const summary = intro?.trim().replace(/\s+/g, ' ');
  if (heading !== '# Everything Presence Pro ' + version || !summary ||
      summary.startsWith('#') || Array.from(summary).length > 255) {
    throw new Error(file + ' needs a matching title and a plain-text introduction of 1–255 characters');
  }
  return summary;
}

if (require.main === module) {
  const summary = releaseSummary(process.argv[2]);
  if (summary) process.stdout.write(summary);
}

module.exports = { releaseSummary };
