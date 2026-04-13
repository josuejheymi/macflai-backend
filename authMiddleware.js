const admin = require('./firebaseAdmin');

// Middleware para interceptar y validar Bearer Tokens
const verificarToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    
    // Verifica existencia y formato del header
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        console.error("🔒 Autenticación denegada: Bearer Token faltante o mal estructurado.");
        return res.status(401).json({ success: false, error: "Unauthorized. Missing or invalid Bearer token." });
    }

    const idToken = authHeader.split('Bearer ')[1];

    try {
        // Valida contra la infraestructura de Firebase
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        
        // Inyecta payload del token (incluyendo el UID) a la request
        req.user = decodedToken;
        next();
    } catch (error) {
        console.error("🔒 Autenticación denegada: Token expirado o inválido.", error.message);
        return res.status(401).json({ success: false, error: "Unauthorized. Token expired or invalid." });
    }
};

module.exports = verificarToken;
