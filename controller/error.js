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

export { errorHandler };
