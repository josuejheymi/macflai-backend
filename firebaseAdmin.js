const admin = require('firebase-admin');
const path = require('path');
const fs = require('fs');

const serviceAccountPath = path.join(__dirname, 'serviceAccountKey.json');

if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = require(serviceAccountPath);
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
    });
    console.log("🔒 Firebase Admin inicializado exitosamente.");
} else {
    console.error("❌ Archivo serviceAccountKey.json no encontrado. Firebase Admin no se inicializó mediante credenciales.");
    // Fallback opcional para default environment variables si aplica en producción
    admin.initializeApp();
}

module.exports = admin;
