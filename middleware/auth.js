const jwt = require('jsonwebtoken');
require('dotenv').config();

const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    console.log('🔍 Auth check - Header:', authHeader ? 'Present' : 'Missing');
    console.log('🔍 Auth check - Token:', token ? 'Present' : 'Missing');

    if (!token) {
        console.log('❌ No token provided');
        return res.sendStatus(401); // 401: Not logged in / Invalid credentials
    }

    jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, user) => {
        if (err) {
            console.log('❌ Token verification failed:', err.message);
            return res.sendStatus(403); // 403: Logged in but not allowed to proceed
        }
        console.log('✅ Token verified for user:', user.email);
        req.user = user;
        next();
    });
};

module.exports = authenticateToken;