/** Saves `content` as a download named after the Project. */
export const downloadExport = (projectTitle, extension, content, type) => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${projectTitle.toLowerCase().replace(/\s+/g, '-')}-export.${extension}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
