-- Create user_selections table to track which items each user selected
CREATE TABLE IF NOT EXISTS user_selections (
    id SERIAL PRIMARY KEY,
    room_code VARCHAR(10) NOT NULL,
    user_id INTEGER NOT NULL,
    item_index INTEGER NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (room_code) REFERENCES rooms(code),
    FOREIGN KEY (user_id) REFERENCES users(id),
    UNIQUE(room_code, user_id, item_index)
);

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS idx_user_selections_room_user ON user_selections(room_code, user_id); 