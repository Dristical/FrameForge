// Writes the GitHub release notes for the version in package.json to stdout: that version's
// section of CHANGELOG.md, the installer's SHA-256, and the install and licence notes.
//   node scripts/release-notes.ts dist/FrameForge-Setup-0.1.0.exe > notes.md
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const { version } = JSON.parse(readFileSync(join(root, 'app', 'package.json'), 'utf8')) as { version: string };
const installer = process.argv[2];
if (!installer) throw new Error('Usage: node scripts/release-notes.ts <installer.exe>');

const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const heading = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\][^\\n]*\\n`, 'm');
const m = heading.exec(changelog);
if (!m) throw new Error(`CHANGELOG.md has no "## [${version}]" section. Move the Unreleased notes under it before tagging.`);
const rest = changelog.slice(m.index + m[0].length);
const section = rest.slice(0, rest.search(/^## \[/m) === -1 ? undefined : rest.search(/^## \[/m)).trim();

const sha = createHash('sha256').update(readFileSync(installer)).digest('hex');
process.stdout.write(`${section}

## Install

Download **${basename(installer)}** below and run it. No administrator rights are needed.

The installer isn't code-signed yet, so Windows SmartScreen may say "Windows protected your PC":
click **More info**, then **Run anyway**. To check the download, compare its SHA-256 in PowerShell
with \`Get-FileHash ${basename(installer)}\`:

\`\`\`
${sha}
\`\`\`

Requires Windows 10 or 11, 64-bit.

## Licence

FrameForge is free software under the GNU GPL v3 or later. The installer bundles FFmpeg (GPL v3);
where to get its source is in \`resources/ffmpeg/SOURCE.txt\` in the install folder.
`);
