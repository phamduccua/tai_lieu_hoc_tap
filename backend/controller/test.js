const express = require('express');

const router = express.Router();

router.get("/hello", async (req, res) => {
    try {
        res.json({ success: true, data: "Hello, World!" });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;