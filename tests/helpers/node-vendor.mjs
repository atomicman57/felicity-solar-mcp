// Preloaded only by the built-entry smoke test. No requests leave this process.
globalThis.fetch = async (url, init) => {
  const path = new URL(url).pathname;
  if (path === "/userlogin") {
    const body = JSON.parse(init.body);
    if (
      body.userName !== "synthetic-owner" ||
      !/^[A-Za-z0-9+/]+=*$/.test(body.password) ||
      body.password.length < 100
    )
      throw new Error("Expected RSA-encrypted synthetic login");
    return Response.json({ code: 200, data: { token: "synthetic-session" } });
  }
  if (path === "/plant/list_condition_plant" && init.headers.Authorization === "synthetic-session")
    return Response.json({
      code: 200,
      data: { dataList: [{ id: "built-entry-plant", plantName: "Fake vendor" }], total: 1 },
    });
  throw new Error("Unexpected fake vendor request: " + path);
};
