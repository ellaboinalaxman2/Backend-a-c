const mongoose = require("mongoose");

const jobSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true, unique: true, index: true },
    type: { type: String, enum: ["analyzer", "converter"], required: true, index: true },
    status: {
      type: String,
      enum: ["queued", "processing", "completed", "failed"],
      default: "queued",
      index: true,
    },
    progress: { type: Number, default: 0 },
    stage: { type: String, default: "queued" },
    message: { type: String, default: "Job queued" },
    originalFilename: { type: String, default: "" },
    zipSizeBytes: { type: Number, default: 0 },
    sourceStack: { type: String, default: "auto" },
    targetStack: { type: String, default: "" },
    uploadPath: { type: String, default: "" },
    outputZipPath: { type: String, default: "" },
    outputDir: { type: String, default: "" },
    logPath: { type: String, default: "" },
    logs: { type: [mongoose.Schema.Types.Mixed], default: [] },
    reportSummary: { type: mongoose.Schema.Types.Mixed, default: null },
    resultData: { type: mongoose.Schema.Types.Mixed, default: null },
    error: { type: String, default: "" },
    durationMs: { type: Number, default: 0 },
    queueMode: { type: String, default: "memory" },
    expiresAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.models.Job || mongoose.model("Job", jobSchema);
