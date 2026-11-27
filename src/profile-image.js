const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_DATA_URL_LENGTH = 190 * 1024;

export function resizeProfileImage(file) {
  if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return Promise.reject(new TypeError("Choisissez une image JPG, PNG ou WebP."));
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return Promise.reject(new RangeError("La photo doit faire moins de 12 Mo."));
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Impossible de préparer cette photo."));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("Impossible de préparer cette photo."));
          return;
        }
        if (blob.size > 140 * 1024) {
          reject(new RangeError("Cette photo reste trop volumineuse après compression."));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== "string" || reader.result.length > MAX_DATA_URL_LENGTH) {
            reject(new RangeError("La photo compressée dépasse la taille autorisée."));
            return;
          }
          resolve(reader.result);
        };
        reader.onerror = () => reject(new Error("Impossible de lire la photo compressée."));
        reader.readAsDataURL(blob);
      }, "image/jpeg", 0.78);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Cette image ne peut pas être ouverte."));
    };
    image.src = objectUrl;
  });
}
