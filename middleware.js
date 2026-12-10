import { matchedData } from "express-validator";
import { notFoundError } from "./helpers.js";
import { prisma } from "./lib/prisma.js";

function errorHandler(error, req, res, next) {
  console.log("ERROR HANDLER", error);

  if (res.headersSent) {
    return next(error);
  }

  if (error.status === 404) {
    const msg = error.helper ? error.message : "Not Found";
    return res.status(404).render("error", { status: 404, error: msg });
  }

  res.status(500).render("error", { status: 500, error: "Server error" });
}

function requireAuth(req, res, next) {
  req.user ? next() : res.redirect("/login");
}

async function isFolderOwner(folderId, userId) {
  const count = await prisma.folder.count({
    where: { id: folderId, ownerId: userId },
  });
  return count > 0;
}

async function isFileOwner(fileId, userId) {
  const count = await prisma.file.count({
    where: { id: fileId, ownerId: userId },
  });
  return count > 0;
}

async function requireItemOwner(req, res, next) {
  const { folderId, fileId } = matchedData(req);
  if (folderId === 0) return next();
  const [label, isOwner, id] = folderId
    ? ["Folder", isFolderOwner, folderId]
    : ["File", isFileOwner, fileId];

  if (!(await isOwner(id, req.user.id))) return next(notFoundError(label));
  next();
}

async function requireShareAccess(req, res, next) {
  const { token, folderId, fileId } = matchedData(req);
  const shareInfo = await prisma.shareLink.findUnique({
    where: { token },
  });

  if (folderId === 0) return next(notFoundError("Folder"));
  if (!shareInfo) return next(notFoundError("Share"));

  if (fileId) {
    const fileInfo = await prisma.file.findUnique({
      where: { id: fileId },
    });
    if (!fileInfo || !shareInfo.childrenIds.includes(fileInfo.folderId)) {
      console.log("Unauthorised access blocked file:", fileInfo?.name);
      return next(notFoundError("File"));
    }
  }

  if (folderId) {
    const folderInfo = await prisma.folder.findUnique({
      where: { id: folderId },
    });
    if (!folderInfo || !shareInfo.childrenIds.includes(folderInfo.id)) {
      console.log("Unauthorised access blocked. Folder:", folderInfo?.name);
      return next(notFoundError("Folder"));
    }
  }
  next();
}

function rejectRootFolder(req, res, next) {
  const { folderId } = matchedData(req);
  if (folderId === 0) return res.redirect("/user/folder/0");
  next();
}

export {
  errorHandler,
  requireAuth,
  requireItemOwner,
  requireShareAccess,
  rejectRootFolder,
};
