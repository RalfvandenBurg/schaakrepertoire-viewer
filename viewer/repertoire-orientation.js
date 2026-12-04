function repertoireOrientationFromPath(path) {
  const folders = path.split(/[\\/]/).slice(0, -1);
  for (const folder of folders) {
    let name;
    try {
      name = decodeURIComponent(folder).toLowerCase();
    } catch {
      continue;
    }
    if (name === "wit") return "white";
    if (name === "zwart") return "black";
  }
  return null;
}
