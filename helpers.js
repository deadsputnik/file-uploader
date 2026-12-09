export function notFoundError(itemName) {
  const err = new Error(`${itemName} not found`);
  err.status = 404;
  return err;
}

async function getDescendantIds(db, folderId) {
  const children = await db.$queryRaw`
  WITH RECURSIVE ChildrenFolders AS (
    SELECT id, "parentId"
    FROM "Folder"
    WHERE id = ${folderId}
    UNION ALL

    SELECT e.id, e."parentId"
    FROM "Folder" e
    JOIN ChildrenFolders r ON e."parentId" = r.id
  )
  SELECT id FROM ChildrenFolders
  `;

  const ids = children.map((row) => row.id);
  return ids;
}

async function updateShareChildren(db, folderId) {
  const descendantIds = await getDescendantIds(db, folderId);
  await db.shareLink.updateMany({
    where: { folderId: folderId },
    data: { childrenIds: descendantIds },
  });
}

function getExpirationCountdown(expiresAt) {
  const ms = new Date(expiresAt) - Date.now();
  const d = (ms / 864e5) | 0;
  const h = ((ms / 36e5) % 24) | 0;
  const m = ((ms / 6e4) % 60) | 0;
  const s = ((ms / 1e3) % 60) | 0;

  return `Expires in: ${d}d ${h}h ${m}m ${s}s`;
}

export {
  notFoundError,
  getDescendantIds,
  updateShareChildren,
  getExpirationCountdown,
};
