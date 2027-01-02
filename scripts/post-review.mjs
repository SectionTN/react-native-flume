// Posts the findings of a review as one pull request review. --print shows the request and sends nothing.
import process from 'node:process';

const {
  GITHUB_REPOSITORY: repo,
  GITHUB_TOKEN: token,
  PR: pr,
  HEAD: head,
  FROM: from,
  REVIEW: review,
} = process.env;
const LABELS = { important: 'Important', pre_existing: 'Older than this change', nit: 'Nit' };

async function github(path, body) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

// GitHub takes a comment only on a line that the diff shows.
function linesOf(patch = '') {
  const lines = new Set();
  let line = 0;
  for (const text of patch.split('\n')) {
    const hunk = text.match(/^@@ -\S+ \+(\d+)/);
    if (hunk) line = Number(hunk[1]);
    else if (text.startsWith('+') || text.startsWith(' ')) lines.add(line++);
  }
  return lines;
}

async function shownLines() {
  const shown = new Map();
  for (let page = 1; ; page++) {
    const files = await github(`pulls/${pr}/files?per_page=100&page=${page}`);
    for (const file of files) shown.set(file.filename, linesOf(file.patch));
    if (files.length < 100) return shown;
  }
}

// Outside code, @objc or @property would call the person with that name.
const quiet = (text) =>
  text
    .replace(/sk-ant-[\w-]+/g, '[removed]')
    .split(/(```[\s\S]*?```|`[^`]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/@(?=\w)/g, '@<!-- -->')))
    .join('');

const textOf = ({ severity, problem, example, fix }) =>
  quiet(
    [`**${LABELS[severity]}.** ${problem}`, example, fix && `Fix: ${fix}`]
      .filter(Boolean)
      .join('\n\n'),
  );
const listOf = (title, items) =>
  items.length ? `${title}\n\n${items.map((item) => `- ${quiet(item)}`).join('\n')}` : '';

const { findings, fixed, followed } = JSON.parse(review);
const shown = await shownLines();
const inDiff = findings.filter(({ path, line }) => shown.get(path)?.has(line));
const outside = findings.filter((finding) => !inDiff.includes(finding));
const count = Object.entries(LABELS)
  .map(([severity, label]) => [
    findings.filter((one) => one.severity === severity).length,
    label.toLowerCase(),
  ])
  .filter(([many]) => many > 0)
  .map(([many, label]) => `${many} ${label}`)
  .join(', ');

const request = {
  commit_id: head,
  event: 'COMMENT',
  body: [
    `Read ${from.slice(0, 7)} to ${head.slice(0, 7)}. ${count ? `Found: ${count}.` : 'Found no problem.'}`,
    ...outside.map((one) => `\`${one.path}:${one.line}\`, not in this diff\n\n${textOf(one)}`),
    listOf('Fixed since an earlier review:', fixed),
    listOf('Followed through the code and found right:', followed),
  ]
    .filter(Boolean)
    .join('\n\n'),
  comments: inDiff.map((one) => ({
    path: one.path,
    line: one.line,
    side: 'RIGHT',
    body: textOf(one),
  })),
};

if (process.argv.includes('--print')) console.log(JSON.stringify(request, null, 2));
else console.log((await github(`pulls/${pr}/reviews`, request)).html_url);
