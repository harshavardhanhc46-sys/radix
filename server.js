const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const multer = require("multer");
const Tesseract = require("tesseract.js");

const app = express();
app.use(express.json());
app.use(cors());

const upload = multer({ dest: "uploads/" });

// ================== CONFIG ==================
const PORT = 5000;
const incomeThreshold = 500000;
const dependentMultiplier = 10;
const locationBonus = {
  rural: 20,
  urban: 5,
};

// ================== DB ==================
mongoose.connect("mongodb://127.0.0.1:27017/radixDB");
mongoose.connection.once("open", () => {
  console.log("MongoDB connected");
});

// ================== SCHEMA ==================
const applicantSchema = new mongoose.Schema({
  name: String,
  income: Number,
  dependents: Number,
  location: String,
  pan: String,
  phone: String,
  ipAddress: String,
  priorityScore: Number,
  trustScore: Number,
  finalScore: Number,
  status: { type: String, default: "Pending" },
});

const Applicant = mongoose.model("Applicant", applicantSchema);

// ================== HELPERS ==================

// Priority Score
function calculatePriority(income, dependents, location) {
  const incomeFactor = 100 - (income / incomeThreshold) * 100;
  const dependentFactor = dependents * dependentMultiplier;
  const locBonus = locationBonus[location.toLowerCase()] || 0;
  return incomeFactor + dependentFactor + locBonus;
}

// Trust Score
async function calculateTrust(pan, phone) {
  let score = 100;

  const existingPan = await Applicant.findOne({ pan });
  if (existingPan) score -= 40;

  const phoneRegex = /^[6-9]\d{9}$/;
  if (!phoneRegex.test(phone)) score -= 20;

  return score;
}

// ✅ SIMPLE AI FRAUD (STABLE)
function detectFraudAI(applicant) {
  try {
    if (applicant.income > 1000000 && applicant.dependents > 5) return true;
    if (applicant.income < 50000 && applicant.dependents === 0) return true;
    return false;
  } catch {
    return false;
  }
}

// ================== FRAUD MIDDLEWARE ==================
const verifyFraud = async (req, res, next) => {
  const { income, dependents, ipAddress } = req.body;

  const sameIP = await Applicant.countDocuments({ ipAddress });
  if (sameIP > 3) {
    return res.status(400).json({ error: "Too many requests from same IP" });
  }

  const duplicate = await Applicant.findOne({ income, dependents });
  if (duplicate) {
    return res.status(400).json({ error: "Duplicate pattern detected" });
  }

  next();
};

// ================== APPLY ==================
app.post("/api/apply", verifyFraud, async (req, res) => {
  try {
    const { name, income, dependents, location, pan, phone, ipAddress } = req.body;

    console.log("User Input:", req.body);

    // AI fraud check
    if (detectFraudAI({ income, dependents, location })) {
      return res.status(400).json({ error: "AI Fraud Detected" });
    }

    const priorityScore = calculatePriority(income, dependents, location);
    const trustScore = await calculateTrust(pan, phone);
    const finalScore = priorityScore * (trustScore / 100);

    console.log("Scores:", { priorityScore, trustScore, finalScore });

    const applicant = new Applicant({
      name,
      income,
      dependents,
      location,
      pan,
      phone,
      ipAddress,
      priorityScore,
      trustScore,
      finalScore,
    });

    await applicant.save();

    res.json({ message: "Application submitted", applicant });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ================== OCR API ==================
app.post("/api/verify-aadhaar", upload.single("aadhaar"), async (req, res) => {
  try {
    const result = await Tesseract.recognize(req.file.path, "eng");

    let text = result.data.text;

    // Clean text
    text = text.replace(/\n/g, " ");
    text = text.replace(/[^a-zA-Z0-9 ]/g, "");

    // Extract Aadhaar
    const matches = text.match(/\d{4}\s?\d{4}\s?\d{4}/g);

    let aadhaarNumber = null;

    if (matches) {
      for (let num of matches) {
        const clean = num.replace(/\s/g, "");

        if (clean.length === 12 && !/^(\d)\1{11}$/.test(clean)) {
          aadhaarNumber = clean.replace(/(\d{4})(\d{4})(\d{4})/, "$1 $2 $3");
          break;
        }
      }
    }

    res.json({
      aadhaarNumber,
      message: aadhaarNumber ? "Aadhaar detected ✅" : "Not detected ❌",
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ================== ANALYTICS ==================
app.get("/api/analytics", async (req, res) => {
  const approved = await Applicant.countDocuments({ status: "Approved" });
  const flagged = await Applicant.countDocuments({ status: "Flagged" });
  const pending = await Applicant.countDocuments({ status: "Pending" });

  res.json({
    pieChart: { Approved: approved, Flagged: flagged, Pending: pending },
  });
});

// ================== START ==================
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});