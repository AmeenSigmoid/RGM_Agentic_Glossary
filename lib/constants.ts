export const COUNTRIES = [
  { id: "AU", name: "Australia" },
  { id: "UK", name: "United Kingdom" },
  { id: "FR", name: "France" },
  { id: "DE", name: "Germany" },
  { id: "IN", name: "India" },
  { id: "MY", name: "Malaysia" },
  { id: "OTHER", name: "Other" },
] as const;

export const DOCUMENT_TYPES = [
  { id: "STTM_VF", label: "STTM – Visual Fabric (VF)", source_system: "VF" },
  { id: "STTM_PROMAX", label: "STTM – PROMAX", source_system: "PROMAX" },
  { id: "ACTIVITY_TREATMENT", label: "VF Activity Treatment", source_system: "VF" },
  { id: "BUSINESS_RULES", label: "Business rules / retailer terms", source_system: "UNKNOWN" },
  { id: "GLOSSARY", label: "KPI glossary / definitions", source_system: "GLOBAL" },
  { id: "OTHER", label: "Other supporting document", source_system: "UNKNOWN" },
] as const;

export const ALLOWED_EXTENSIONS = [".xlsx", ".xls", ".pdf", ".docx", ".png", ".jpg", ".jpeg"] as const;

export const JOB_STATUS_LABEL: Record<string, string> = {
  uploaded: "Uploaded",
  processing: "Processing",
  completed: "Completed",
  failed: "Failed",
};
