import { Router } from "express";
import {
  getAddFile,
  uploadFile,
  getFolder,
  download,
  deleteFile,
  createFolder,
  deleteFolder,
  getShareFolder,
  shareFolder,
  stopSharingFolder,
  renameFolder,
  getRename,
} from "../controller.js";
import {
  handleUploadError,
  allowExtensions,
  requireAuth,
  requireItemOwner,
  rejectRootFolder,
} from "../middleware.js";
import {
  handleRequestValidation,
  handleFolderNameValidation,
  handleRenameFolderValidation,
} from "../handleValidators.js";
import {
  validateFileId,
  validateFolderId,
  validateFolderName,
  validateShareTime,
  validateDeleteToken,
} from "../validators.js";
import multer from "multer";
import path from "node:path";

const upload = multer({
  fileFilter: allowExtensions,
  limits: { fileSize: 1024 * 1024 },
  dest: path.join(import.meta.dirname, "..", "filestore"),
});

const userRouter = Router();

// USER PATHS
userRouter.use("/", requireAuth);

// USER FOLDER
userRouter.use(
  "/folder/:folderId",
  validateFolderId,
  handleRequestValidation,
  requireItemOwner,
);
userRouter.post(
  "/folder/:folderId/create-new-folder",
  validateFolderName,
  handleFolderNameValidation,
  createFolder,
);

userRouter.get("/folder/:folderId", getFolder);
userRouter.get("/folder/:folderId/upload", getAddFile);
userRouter.get("/folder/:folderId/share", rejectRootFolder, getShareFolder);
userRouter.get("/folder/:folderId/edit", rejectRootFolder, getRename);

userRouter.post(
  "/folder/:folderId/rename",
  validateFolderName,
  handleRenameFolderValidation,
  renameFolder,
);
userRouter.post(
  "/folder/:folderId/share",
  validateShareTime,
  handleRequestValidation,
  rejectRootFolder,
  shareFolder,
);
userRouter.post(
  "/folder/:folderId/stopShare",
  validateDeleteToken,
  handleRequestValidation,
  rejectRootFolder,
  stopSharingFolder,
);
userRouter.post(
  "/folder/:folderId/upload",
  upload.array("uploaded_file"),
  handleUploadError,
  uploadFile,
);
userRouter.post("/folder/:folderId/delete", rejectRootFolder, deleteFolder);
// USER FILE
userRouter.use(
  "/file/:fileId",
  validateFileId,
  handleRequestValidation,
  requireItemOwner,
);
userRouter.get("/file/:fileId/download", download);

userRouter.post("/file/:fileId/delete", deleteFile);

export { userRouter };
