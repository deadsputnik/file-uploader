import { matchedData } from "express-validator";
import { prisma } from "./lib/prisma.js";
import bcrypt from "bcryptjs";
import passport from "passport";
import { unlink } from "node:fs/promises";
import { notFoundError } from "./helpers/notFoundError.js";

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

function getHomepage(req, res) {
  res.render("homepage");
}

function getAddFile(req, res) {
  const { folderId } = matchedData(req);
  res.render("addFile", { folderId });
}

function getRegister(req, res) {
  res.render("register");
}

function getLogin(req, res) {
  res.render("sign-in");
}

async function registerAccount(req, res, next) {
  const { username, password } = matchedData(req);
  try {
    const hashedPassword = await bcrypt.hash(password, 12);
    await prisma.user.create({
      data: {
        username: username,
        passwordHash: hashedPassword,
      },
    });

    res.redirect("/");
  } catch (error) {
    if (error.code === "P2002") {
      const inputData = {};
      inputData.username = req.body.username;
      return res.status(400).render("register", {
        inputData,
        errors: [{ msg: "Username already exists" }],
      });
    }
    next(error);
  }
}

async function uploadFile(req, res, next) {
  const { folderId } = matchedData(req);
  const files = req.files ?? [];
  try {
    if (files.length > 0) {
      await prisma.file.createMany({
        data: files.map((file) => ({
          name: file.originalname,
          ownerId: req.user.id,
          link: file.path,
          size: file.size,
          folderId: folderId || null,
        })),
      });
    }
    res.redirect(`/user/folder/${folderId}`);
  } catch (error) {
    for (const file of files) {
      await unlink(file.path).catch((e) => {
        if (e.code !== "ENOENT") console.log("Unlink Failed:", e);
      });
    }
    next(error);
  }
}

const signInUser = [
  passport.authenticate("local", {
    successRedirect: "/",
    failureRedirect: "/login",
    failureMessage: true,
  }),
];

function logout(req, res, next) {
  req.logout((err) => {
    if (err) return next(err);
    res.redirect("/");
  });
}

async function download(req, res, next) {
  const { fileId } = matchedData(req);
  const fileInfo = await prisma.file.findUnique({
    where: { id: fileId },
  });
  if (!fileInfo) return next(notFoundError("File"));
  const path = fileInfo.link;
  const filename = fileInfo.name;
  console.log("downloading: " + filename);
  res.download(path, filename);
}

async function deleteFile(req, res, next) {
  const { fileId } = matchedData(req);
  try {
    const file = await prisma.file.delete({
      where: { id: fileId, ownerId: req.user.id },
    });

    await unlink(file.link).catch((e) => {
      if (e.code !== "ENOENT") console.log("Unlink file failed:", e);
    });

    return res.redirect(`/user/folder/${file.folderId || 0}`);
  } catch (error) {
    if (error.code === "P2025") return next(notFoundError("File"));
    next(error);
  }
}

async function getSharedFolderList(userId) {
  const response = await prisma.shareLink.findMany({
    where: {
      expiresAt: { gt: new Date() },
      folder: {
        ownerId: userId,
      },
    },
    select: { childrenIds: true, folderId: true },
  });

  const idList = response.flatMap((entry) => entry.childrenIds);
  const rootIds = response.map((entry) => entry.folderId);
  // needs new Set to remove dupes
  const sharedFolderIds = [...new Set(idList)];

  return { sharedFolderIds, rootIds };
}

async function getFolder(req, res, next) {
  const { folderId } = matchedData(req);

  const folderInfo =
    folderId !== 0
      ? await prisma.folder.findUnique({
          where: { id: folderId },
        })
      : { name: "root", id: 0 };

  const folders = await prisma.folder.findMany({
    where: { ownerId: req.user.id, parentId: folderId || null },
  });

  const files = await prisma.file.findMany({
    where: { ownerId: req.user.id, folderId: folderId || null },
  });

  const { sharedFolderIds, rootIds } = await getSharedFolderList(req.user.id);

  const flash = req.session.flash;
  delete req.session.flash;

  res.render("files", {
    folders,
    files,
    flash,
    folderInfo,
    sharedFolderIds,
    rootIds,
  });
}

async function createFolder(req, res) {
  const { folderId, folderName } = matchedData(req);
  const newFolder = await prisma.folder.create({
    data: {
      name: folderName,
      ownerId: req.user.id,
      parentId: folderId || null,
    },
  });

  // check if parent in share > update share childrenIds
  if (newFolder.parentId) {
    const shares = await prisma.shareLink.findMany({
      where: { childrenIds: { has: newFolder.parentId } },
    });

    for (const share of shares) {
      await updateShareChildren(prisma, share.folderId);
    }
  }

  res.redirect(`/user/folder/${newFolder.parentId || 0}`);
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

async function deleteFolder(req, res, next) {
  const { folderId } = matchedData(req);

  try {
    const folderIds = await getDescendantIds(prisma, folderId);
    const sharedByResponse = await prisma.shareLink.findMany({
      where: { childrenIds: { has: folderId } },
      select: { folderId: true },
    });
    const sharedBy = sharedByResponse.map((entry) => entry.folderId);

    const fileList = await prisma.file.findMany({
      where: { folderId: { in: folderIds } },
      select: { link: true },
    });

    const result = await prisma.$transaction(async (tx) => {
      const delRes = await tx.folder.delete({
        where: { id: folderId, ownerId: req.user.id },
      });

      for (const sharedById of sharedBy) {
        await updateShareChildren(tx, sharedById);
      }

      return { parentId: delRes.parentId, fileList };
    });

    await Promise.all(
      result.fileList.map((file) =>
        unlink(file.link).catch((e) => {
          if (e.code !== "ENOENT") console.log("Unlink failed:", e);
        }),
      ),
    );
    res.redirect(`/user/folder/${result.parentId || 0}`);
  } catch (error) {
    if (error.code === "P2025") return next(notFoundError("Folder"));
    next(error);
  }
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

async function getShareFolder(req, res) {
  const { folderId } = matchedData(req);
  const folderInfo = await prisma.folder.findUnique({
    where: { id: folderId },
  });

  const shared = await prisma.shareLink.findFirst({
    where: { folderId, expiresAt: { gt: new Date() } },
  });

  const expiresIn = shared ? getExpirationCountdown(shared.expiresAt) : null;

  const link = shared ? shared.token : null;
  res.render("shareFolder", { folderInfo, link, expiresIn });
}

async function shareFolder(req, res) {
  const { folderId, shareDuration } = matchedData(req);
  const folderInfo = await prisma.folder.findUnique({
    where: { id: folderId },
  });
  const shareForMs = shareDuration * 60 * 1000;
  const expiresAt = new Date(Date.now() + shareForMs);
  const childIds = await getDescendantIds(folderId);
  const response = await prisma.shareLink.create({
    data: {
      expiresAt: expiresAt,
      folderId: folderId,
      childrenIds: childIds,
    },
  });
  res.render("shareFolder", { folderInfo, link: response.token });
}

async function stopSharingFolder(req, res, next) {
  const { folderId, token } = matchedData(req);
  try {
    const folderInfo = await removeShare(token, folderId);
    res.redirect(`/user/folder/${folderInfo.parentId ?? 0}`);
  } catch (error) {
    if (error.code === "P2025") return res.redirect(`/user/folder/${folderId}`);
    next(error);
  }
}

async function removeShare(token, folderId) {
  const share = await prisma.shareLink.delete({
    where: { token, folderId: folderId },
    include: { folder: true },
  });
  return share.folder;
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

async function shareRedirect(req, res, next) {
  const { token } = matchedData(req);
  const shareInfo = await prisma.shareLink.findUnique({
    where: { token: token },
  });

  if (!shareInfo) return next(notFoundError("Share"));

  res.redirect(`/share/${token}/folder/${shareInfo.folderId}`);
}

async function getSharedFolder(req, res) {
  const { token, folderId } = matchedData(req);
  const shareInfo = await prisma.shareLink.findUnique({
    where: { token },
  });

  const folderIsRoot = shareInfo.folderId === folderId;

  const currFolder = await prisma.folder.findUnique({
    where: { id: folderId },
  });

  const folders = await prisma.folder.findMany({
    where: { parentId: currFolder.id },
  });

  const files = await prisma.file.findMany({
    where: { folderId: currFolder.id },
  });

  res.render("sharedFiles", {
    folders,
    files,
    currFolder,
    folderIsRoot,
    token,
  });
}

function rejectRootFolder(req, res, next) {
  const { folderId } = matchedData(req);
  if (folderId === 0) return res.redirect("/user/folder/0");
  next();
}

async function getRename(req, res, next) {
  const { folderId } = matchedData(req);
  const folderInfo = await prisma.folder.findUnique({
    where: { id: folderId },
  });
  res.render("renameFolder", { folderInfo });
}

async function renameFolder(req, res) {
  const { folderId, folderName } = matchedData(req);
  await prisma.folder.update({
    where: { id: folderId },
    data: { name: folderName },
  });
  res.redirect(`/user/folder/${folderId}`);
}

export {
  errorHandler,
  requireAuth,
  requireItemOwner,
  getHomepage,
  getAddFile,
  getRegister,
  getLogin,
  registerAccount,
  signInUser,
  logout,
  uploadFile,
  getFolder,
  download,
  deleteFile,
  createFolder,
  deleteFolder,
  getShareFolder,
  shareFolder,
  stopSharingFolder,
  requireShareAccess,
  getSharedFolder,
  shareRedirect,
  rejectRootFolder,
  getRename,
  renameFolder,
};
