# Cleanshot

Share the screenshot. Not your secrets.

Drop a screenshot and Cleanshot finds the sensitive parts and covers them before you post it: emails, phone numbers, IBANs, card numbers (Luhn-checked), API keys and tokens, @handles and faces.

Every hit is listed. Untick what is fine, drag on the image to cover anything it missed, pick pixelate or blur, then download or copy the clean image.

Everything runs in your browser. There is no server and no upload. OCR: Tesseract.js (WebAssembly). Faces: face-api.js TinyFaceDetector. The blur is drawn into a fresh canvas, so it is baked into the downloaded file.

Live demo: https://cleanshot-eight.vercel.app

Files: `index.html`, `styles.css`, `app.js`. Host it anywhere static.

MIT
