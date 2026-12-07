'use strict';

const project = 'leyuwei/EDAS-Watch';
const releasesAPI = `https://api.github.com/repos/${project}/releases/latest`;

function versionParts(value) {
  const match = typeof value === 'string' && /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value);
  return match ? match.slice(1).map(Number) : [];
}

function newerRelease(current, release) {
  if (!release || release.draft || release.prerelease) return null;
  const installed = versionParts(current);
  const latest = versionParts(release.tag_name);
  if (installed.length !== 3 || latest.length !== 3) return null;
  const firstDifference = latest.findIndex((part, index) => part !== installed[index]);
  if (firstDifference < 0 || latest[firstDifference] < installed[firstDifference]) return null;
  return {
    version: latest.join('.'),
    url: `https://github.com/${project}/releases/tag/${release.tag_name}`
  };
}

module.exports = { releasesAPI, newerRelease };
