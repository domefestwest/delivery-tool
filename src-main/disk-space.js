/**
 * disk-space.js — query free space on a given path.
 *
 * Uses fs.statfs (Node 18.15+) which is cross-platform.
 * Falls back to null if the query fails (we surface a soft warning then).
 */

const fs = require('fs');
const path = require('path');

/**
 * Get free + total disk space for the filesystem containing the given path.
 * @param {string} targetPath — file or directory path on the target drive
 * @returns {Promise<object>} { freeBytes, totalBytes } or { error }
 */
async function getDiskSpace(targetPath) {
  try {
    // Walk up to find an existing parent (in case targetPath is a file
    // that doesn't exist yet but its parent does)
    let queryPath = targetPath;
    while (queryPath && !fs.existsSync(queryPath)) {
      const parent = path.dirname(queryPath);
      if (parent === queryPath) break; // hit root
      queryPath = parent;
    }
    if (!queryPath) return { error: 'No valid parent directory found' };

    // Use fs.statfs (Node 18.15+, cross-platform)
    if (typeof fs.statfs !== 'function' && typeof fs.promises?.statfs !== 'function') {
      return { error: 'fs.statfs not available — requires Node 18.15+' };
    }

    const stats = await fs.promises.statfs(queryPath);
    return {
      freeBytes:  stats.bsize * stats.bavail,
      totalBytes: stats.bsize * stats.blocks,
    };
  } catch (err) {
    return { error: err.message };
  }
}

module.exports = { getDiskSpace };
