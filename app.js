const express = require('express');
const app = express();

require('dotenv').config(); // for importing data from .env file and make them work
const port = process.env.PORT;

const pool = require('./db'); // import db.js for my PostgreSQL connection

const cors = require('cors'); // to make the backend and frontend work together on DIFFIRENT PORTS 
const corsOptions = {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowHeaders: ['Content-Type', 'Authorization'],
}
app.use(cors(corsOptions));

app.use(express.json());

const jwt = require('jsonwebtoken'); // for login authentication and generating a token
const bcrypt = require('bcrypt');
const authenticateToken = require('./middleware/auth');

app.get('/', (req, res) => {
    res.send('Server is running!');
})


//Users Table
app.get('/users', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM users');
        res.json(result.rows);
    } catch (err) {
        console.log(err);
        res.status(500).send('Database error');
    }
})

// REGISTRATION
app.post('/register', async (req, res) => {
    const { name, email, password } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        await pool.query(
            'INSERT INTO users (name, email, password) VALUES ($1, $2, $3)',
            [name, email, hashedPassword]
        );
        res.status(201).send('User registered successfully!');
    } catch (err) {
        console.error(err);
        res.status(500).send('Error registering user');
    }
});

// LOGIN
app.post('/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
        if (result.rows.length === 0) return res.status(400).send('Invalid email address');

        const user = result.rows[0];
        const match = await bcrypt.compare(password, user.password);
        if (!match) return res.status(400).send('Invalid password');

        const accessToken = jwt.sign({ id: user.id, email: user.email }, process.env.ACCESS_TOKEN_SECRET, { expiresIn: '1h', });
        const refreshToken = jwt.sign({ id: user.id, email: user.email }, process.env.REFRESH_TOKEN_SECRET, { expiresIn: '30d' });
        res.json({ accessToken, refreshToken });
        console.log("Access Token: ", accessToken);
        console.log("Refresh Token: ", refreshToken);
    } catch (err) {
        console.error(err);
        res.status(500).send('Error logging in');
    }
});

// After one hour the access token will renew it self automaticly with refresh token
app.post('/refresh-token', (req, res) => {
    try {
        const { token } = req.body;
        console.log('Refresh token requested:', token);
        if (!token) return res.sendStatus(401);

        jwt.verify(token, process.env.REFRESH_TOKEN_SECRET, (err, user) => {
            if (err) return res.sendStatus(403);
            const newAccessToken = jwt.sign({ id: user.id, email: user.email }, process.env.ACCESS_TOKEN_SECRET, { expiresIn: '1h' });
            res.json({ accessToken: newAccessToken })
            console.log('New access token:', newAccessToken);
        });
    } catch (err) {
        console.log('Token Error! Please try again!', err);
        res.status(500).send('Token error')
    }
})



// For Open AI
const multer = require('multer');
const OpenAI = require("openai");
const fs = require("fs");

const upload = multer({
    dest: "uploads/",
    fileFilter: (req, file, cb) => {
        console.log('📁 Multer processing file:', file.originalname, file.mimetype);
        cb(null, true);
    }
});
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

app.post("/api/receipt", authenticateToken, upload.single("image"), async (req, res) => {
    try {
        console.log('🔐 Authentication passed for user:', req.user.email);
        console.log('📋 Request body keys:', Object.keys(req.body));
        console.log('📁 Request file:', req.file);
        console.log('📋 Request headers:', req.headers['content-type']);

        if (!req.file) {
            console.log('❌ No file uploaded');
            return res.status(400).json({ error: "No image file provided" });
        }

        const imagePath = req.file.path;
        console.log('📸 Receipt scan requested by user:', req.user.email);
        console.log('📁 Image saved to:', imagePath);

        // Read the image file
        const imageBuffer = fs.readFileSync(imagePath);
        const base64Image = imageBuffer.toString('base64');

        const response = await openai.chat.completions.create({
            model: "gpt-4o", // Updated to current model
            messages: [
                {
                    role: "user",
                    content: [
                        {
                            type: "text",
                            text: "Analyze this receipt image and extract all items with their prices. Return the data in this exact JSON format: [{\"name\": \"item name\", \"price\": \"price\"}]. Only return the JSON array, no other text."
                        },
                        {
                            type: "image_url",
                            image_url: {
                                url: `data:image/jpeg;base64,${base64Image}`
                            }
                        },
                    ],
                },
            ],
            max_tokens: 1000,
        });

        const itemsText = response.choices[0]?.message?.content;
        console.log('🤖 OpenAI response:', itemsText);

        // Parse the JSON response - handle markdown code blocks
        let items;
        try {
            // Remove markdown code blocks and any extra text
            let cleanJson = itemsText
                .replace(/```json\s*/g, '')  // Remove opening ```json
                .replace(/```\s*$/g, '')     // Remove closing ```
                .trim();

            // If still not valid JSON, try to extract just the array
            if (!cleanJson.startsWith('[')) {
                const match = cleanJson.match(/\[.*\]/s);
                if (match) {
                    cleanJson = match[0];
                }
            }

            items = JSON.parse(cleanJson);
            console.log('✅ Items parsed successfully:', items.length, 'items');
        } catch (parseError) {
            console.error('❌ Error parsing OpenAI response:', parseError);
            console.error('❌ Raw response:', itemsText);
            return res.status(500).json({ error: "Failed to parse receipt data" });
        }

        // Generate random room code
        const roomCode = Math.random().toString(36).substring(2, 8).toUpperCase();

        // Create room in database
        try {
            console.log('🏠 Attempting to create room with code:', roomCode);
            console.log('🏠 User ID:', req.user.id);
            console.log('🏠 Items count:', items.length);

            await pool.query(
                'INSERT INTO rooms (code, creator_id, items, created_at) VALUES ($1, $2, $3, NOW())',
                [roomCode, req.user.id, JSON.stringify(items)]
            );
            console.log('🏠 Room created successfully with code:', roomCode);
        } catch (dbError) {
            console.error('❌ Database error creating room:', dbError);
            console.error('❌ Error details:', dbError.message);

            // For now, let's still return the room data even if database fails
            console.log('⚠️ Database failed, but continuing with room creation');
            console.log('📦 Sending room data to frontend (without DB):', { roomCode, items });
            res.json({ roomCode, items });
            return;
        }

        console.log('🏠 Database operation completed, continuing to file cleanup');

        // Clean up the uploaded file
        fs.unlinkSync(imagePath);

        console.log('✅ Receipt processed and room created successfully');
        console.log('📦 Sending room data to frontend:', { roomCode, items });

        // Always return roomCode and items, even if database failed
        const responseData = { roomCode, items };
        console.log('📦 Final response data:', responseData);
        res.json(responseData);

    } catch (err) {
        console.error("❌ OpenAI error:", err.message);

        // Clean up file if it exists
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }

        res.status(500).json({ error: "Failed to extract items from receipt." });
    }
});

// JOIN ROOM
app.get("/api/room/:code", authenticateToken, async (req, res) => {
    try {
        const { code } = req.params;
        console.log('🔍 Room lookup requested for code:', code);
        console.log('🔍 User requesting room:', req.user.email);

        const result = await pool.query(
            'SELECT * FROM rooms WHERE code = $1',
            [code]
        );

        console.log('🔍 Database query result:', result.rows.length, 'rows found');

        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Room not found" });
        }

        const room = result.rows[0];

        // Handle items parsing - it might already be an object or a string
        let items;
        try {
            if (typeof room.items === 'string') {
                items = JSON.parse(room.items);
            } else {
                items = room.items; // Already an object
            }
        } catch (parseError) {
            console.error('❌ Error parsing room items:', parseError);
            return res.status(500).json({ error: "Failed to parse room data" });
        }

        // Get user selections for this room with user emails
        const selectionsResult = await pool.query(
            'SELECT us.*, u.email FROM user_selections us JOIN users u ON us.user_id = u.id WHERE us.room_code = $1',
            [code]
        );

        console.log('✅ Room found:', room.code);
        console.log('✅ Items loaded:', items.length, 'items');
        console.log('✅ User selections:', selectionsResult.rows.length, 'selections');

        res.json({
            roomCode: room.code,
            items: items,
            createdAt: room.created_at,
            creatorId: room.creator_id,
            userSelections: selectionsResult.rows,
            currentUserId: req.user.id
        });

    } catch (error) {
        console.error('❌ Error joining room:', error);
        console.error('❌ Error details:', error.message);
        console.error('❌ Error stack:', error.stack);
        res.status(500).json({ error: "Failed to join room: " + error.message });
    }
});

// SELECT ITEMS
app.post("/api/room/:code/select", authenticateToken, async (req, res) => {
    try {
        const { code } = req.params;
        const { itemIndex } = req.body;

        console.log('✅ User selecting item:', req.user.email, 'item index:', itemIndex);

        // Add user selection
        await pool.query(
            'INSERT INTO user_selections (room_code, user_id, item_index) VALUES ($1, $2, $3) ON CONFLICT (room_code, user_id, item_index) DO NOTHING',
            [code, req.user.id, itemIndex]
        );

        console.log('✅ Item selection saved');
        res.json({ success: true });

    } catch (error) {
        console.error('❌ Error selecting item:', error);
        res.status(500).json({ error: "Failed to select item" });
    }
});

// UNSELECT ITEMS
app.delete("/api/room/:code/select/:itemIndex", authenticateToken, async (req, res) => {
    try {
        const { code, itemIndex } = req.params;

        console.log('✅ User unselecting item:', req.user.email, 'item index:', itemIndex);

        // Remove user selection
        await pool.query(
            'DELETE FROM user_selections WHERE room_code = $1 AND user_id = $2 AND item_index = $3',
            [code, req.user.id, itemIndex]
        );

        console.log('✅ Item selection removed');
        res.json({ success: true });

    } catch (error) {
        console.error('❌ Error unselecting item:', error);
        res.status(500).json({ error: "Failed to unselect item" });
    }
});

// GET ROOM SPLITS
app.get("/api/room/:code/splits", authenticateToken, async (req, res) => {
    try {
        const { code } = req.params;

        console.log('🔍 Getting splits for room:', code);

        // Get all selections for this room
        const selectionsResult = await pool.query(
            'SELECT us.*, u.email FROM user_selections us JOIN users u ON us.user_id = u.id WHERE us.room_code = $1',
            [code]
        );

        // Get room items
        const roomResult = await pool.query('SELECT items FROM rooms WHERE code = $1', [code]);
        if (roomResult.rows.length === 0) {
            return res.status(404).json({ error: "Room not found" });
        }

        let items;
        try {
            if (typeof roomResult.rows[0].items === 'string') {
                items = JSON.parse(roomResult.rows[0].items);
            } else {
                items = roomResult.rows[0].items;
            }
        } catch (parseError) {
            return res.status(500).json({ error: "Failed to parse room data" });
        }

        // Calculate splits
        const splits = {};
        const selections = selectionsResult.rows;

        // Group selections by user
        selections.forEach(selection => {
            if (!splits[selection.email]) {
                splits[selection.email] = { items: [], total: 0 };
            }
            splits[selection.email].items.push(selection.item_index);
        });

        // Calculate splits properly
        // First, count how many users selected each item
        const itemUserCounts = {};
        selections.forEach(selection => {
            if (!itemUserCounts[selection.item_index]) {
                itemUserCounts[selection.item_index] = 0;
            }
            itemUserCounts[selection.item_index]++;
        });

        console.log('🔍 Item user counts:', itemUserCounts);
        console.log('🔍 All selections:', selections);

        // Calculate totals for each user (split shared items)
        Object.keys(splits).forEach(userEmail => {
            const userItems = splits[userEmail].items;
            let total = 0;

            console.log(`🔍 Calculating for user: ${userEmail}`);
            console.log(`🔍 User items:`, userItems);

            userItems.forEach(itemIndex => {
                const itemPrice = parseFloat(items[itemIndex].price.replace(',', '.'));
                const usersForThisItem = itemUserCounts[itemIndex];
                const userShare = itemPrice / usersForThisItem;

                console.log(`🔍 Item ${itemIndex}: price=${itemPrice}, users=${usersForThisItem}, share=${userShare}`);
                total += userShare;
            });

            console.log(`🔍 Total for ${userEmail}: ${total}`);
            splits[userEmail].total = total;
        });

        console.log('✅ Splits calculated:', splits);
        res.json({ splits, items });

    } catch (error) {
        console.error('❌ Error getting splits:', error);
        res.status(500).json({ error: "Failed to get splits" });
    }
});

// LOGOUT
app.post("/api/logout", authenticateToken, async (req, res) => {
    try {
        console.log('🚪 User logging out:', req.user.email);

        // In a real app, you might want to:
        // 1. Add the refresh token to a blacklist
        // 2. Clear user sessions
        // 3. Log the logout event

        console.log('✅ Logout successful for user:', req.user.email);
        res.json({ success: true, message: "Logged out successfully" });

    } catch (error) {
        console.error('❌ Error during logout:', error);
        res.status(500).json({ error: "Failed to logout" });
    }
});

// CHECK DATABASE TABLES
app.get("/api/check-db", async (req, res) => {
    try {
        // Check if rooms table exists
        const result = await pool.query(`
            SELECT EXISTS (
                SELECT FROM information_schema.tables 
                WHERE table_name = 'rooms'
            );
        `);

        const roomsTableExists = result.rows[0].exists;
        console.log('📊 Rooms table exists:', roomsTableExists);

        if (roomsTableExists) {
            // Count rooms
            const countResult = await pool.query('SELECT COUNT(*) FROM rooms');
            const roomCount = countResult.rows[0].count;
            console.log('📊 Total rooms:', roomCount);
        }

        res.json({
            roomsTableExists,
            message: roomsTableExists ? 'Database ready' : 'Please create rooms table'
        });
    } catch (error) {
        console.error('❌ Database check error:', error);
        res.status(500).json({ error: "Database connection failed" });
    }
});

// Start the server:
app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`);
})