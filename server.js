// ======================= SERVER SETUP =======================
const express = require("express");
const app = express();
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const fse = require("fs-extra");
const XLSX = require("xlsx");
const multer = require("multer");

// MongoDB Connection
require("./db");

// Models
const Entry = require("./models/Entry");
const Expense = require("./models/Expense");

// CORS
app.use(
  cors({
    origin: "*",
    methods: "GET,POST,PUT,DELETE",
    allowedHeaders: "Content-Type",
  })
);

// Middleware
app.use(express.json());
app.use(express.static(__dirname));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Ensure uploads folder exists
if (!fs.existsSync("uploads")) fs.mkdirSync("uploads");

// ======================= MULTER UPLOAD =======================

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uid = req.body.uid || "general";
    const dir = path.join(__dirname, "uploads", uid);
    fse.ensureDirSync(dir);
    cb(null, dir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}${ext}`);
  },
});

const upload = multer({ storage });

// ======================= PAGES =======================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "login.html"));
});

app.get("/:page", (req, res) => {
  const page = req.params.page;

  const allowed = [
    "login.html",
    "dashboard.html",
    "entry.html",
    "ledger.html",
    "customer.html",
    "expenses.html",
    "analysis.html",
    "index.html",
  ];

  if (!allowed.includes(page)) return res.status(404).send("Page not found");

  if (page === "customer.html" && !req.query.uid) {
    return res.send(`
      <script>
        alert("No UID provided. Open from Ledger page.");
        window.location.href="ledger.html";
      </script>
    `);
  }

  res.sendFile(path.join(__dirname, page));
});

// ======================= SAVE ENTRY =======================

app.post("/save-entry", async (req, res) => {
  try {
    const newEntry = req.body;

    // Normalize payments
    newEntry.payments = Array.isArray(newEntry.payments)
      ? newEntry.payments.map((p) => ({
          date: p.date || new Date().toLocaleDateString("en-GB"),
          paid: Number(p.paid || 0),
          expenditure: Number(p.expenditure || 0),
          mode: p.mode || "Cash",
        }))
      : newEntry.paid || newEntry.expenditure
      ? [
          {
            date: newEntry.date || new Date().toLocaleDateString("en-GB"),
            paid: Number(newEntry.paid || 0),
            expenditure: Number(newEntry.expenditure || 0),
            mode: newEntry.mode || "Cash",
          },
        ]
      : [];

    // Totals
    const totalPaid = newEntry.payments.reduce((s, p) => s + p.paid, 0);
    const totalExp = newEntry.payments.reduce((s, p) => s + p.expenditure, 0);

    newEntry.paid = totalPaid;
    newEntry.expenditure = totalExp;
    newEntry.due = Number(newEntry.amount || 0) - totalPaid;
    newEntry.balance = totalPaid - totalExp;
    newEntry.date =
      newEntry.payments[0]?.date ||
      newEntry.date ||
      new Date().toLocaleDateString("en-GB");

    // Update if exists
    const existing = await Entry.findOne({ uniqueID: newEntry.uniqueID });

    if (existing) {
      await Entry.updateOne({ uniqueID: newEntry.uniqueID }, { $set: newEntry });
      return res.json({ success: true, entry: newEntry });
    }

    // Create new
    const entry = new Entry(newEntry);
    await entry.save();
    res.json({ success: true, entry });
  } catch (err) {
    console.log("save-entry error:", err);
    res.status(500).json({ success: false });
  }
});

// ======================= GET ENTRIES =======================
// Sorting by createdAt ensures newest entries appear on top

app.get("/get-entries", async (req, res) => {
  try {
    const entries = await Entry.find().sort({ createdAt: -1 });
    res.json(entries);
  } catch (err) {
    console.log("get-entries error:", err);
    res.status(500).json([]);
  }
});

// ======================= DELETE ENTRY =======================

app.delete("/delete-entry/:uid", async (req, res) => {
  try {
    const uid = req.params.uid;

    const deleted = await Entry.findOneAndDelete({ uniqueID: uid });

    if (!deleted) {
      return res.json({ success: false, message: "Entry not found" });
    }

    const dir = path.join(__dirname, "uploads", uid);
    if (fs.existsSync(dir)) fse.removeSync(dir);

    res.json({ success: true });
  } catch (err) {
    console.log("delete-entry error:", err);
    res.status(500).json({ success: false });
  }
});

// ======================= UPDATE PAYMENT HISTORY =======================

app.post("/update-history", async (req, res) => {
  try {
    const { uniqueID, payments } = req.body;

    const normalized = payments.map((p) => ({
      date: p.date || new Date().toLocaleDateString("en-GB"),
      paid: Number(p.paid || 0),
      expenditure: Number(p.expenditure || 0),
      mode: p.mode || "Cash",
    }));

    const totalPaid = normalized.reduce((s, p) => s + p.paid, 0);
    const totalExp = normalized.reduce((s, p) => s + p.expenditure, 0);

    const entry = await Entry.findOne({ uniqueID });
    if (!entry) return res.json({ success: false });

    entry.payments = normalized;
    entry.paid = totalPaid;
    entry.expenditure = totalExp;
    entry.due = entry.amount - totalPaid;
    entry.balance = totalPaid - totalExp;

    await entry.save();

    res.json({ success: true, entry });
  } catch (err) {
    console.log("update-history error:", err);
    res.status(500).json({ success: false });
  }
});

// ======================= EXPENSES =======================

app.get("/expenses", async (req, res) => {
  const data = await Expense.find().sort({ createdAt: -1 });
  res.json(data);
});

app.post("/add-expense", async (req, res) => {
  try {
    await Expense.create(req.body);
    res.json({ success: true });
  } catch {
    res.json({ success: false });
  }
});

app.post("/edit-expense", async (req, res) => {
  try {
    const { _id, date, description, amount } = req.body;
    const exp = await Expense.findById(_id);

    if (!exp) return res.json({ success: false });

    exp.date = date || exp.date;
    exp.description = description || exp.description;
    exp.amount = Number(amount || exp.amount);

    await exp.save();
    res.json({ success: true });
  } catch {
    res.json({ success: false });
  }
});

app.delete("/delete-expense/:id", async (req, res) => {
  try {
    await Expense.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch {
    res.json({ success: false });
  }
});

// ======================= START SERVER =======================

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log("Server running on port " + PORT);
});
