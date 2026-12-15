const express = require('express');
const router = express.Router();
const multer = require('multer');
const adminAuth = require('../middleware/adminAuth');
const {
  getPaymentSettings,
  updatePaymentSettings,
  uploadPaymentProof,
  lookupMembership,
  enrollSubscription,
  renewMembership,
  getAdminSubscriptionOrders,
  reviewSubscriptionOrder,
  getAdminMembers,
  updateMemberStatus,
  updateMembershipStatus,
} = require('../controllers/membershipController');
const {
  getImportSchema,
  downloadImportTemplate,
  inspectImportFile,
  previewImportMembers,
  formatImportXlsx,
  executeImportMembers,
} = require('../controllers/memberImportController');

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB limit for payment screenshots
  },
});

// ================= PUBLIC ENDPOINTS =================
// 1. Payment QR / UPI info
router.get('/payment-settings', getPaymentSettings);

// 2. Upload screenshot proof (Public for subscribers)
router.post('/upload-proof', upload.single('file'), uploadPaymentProof);

// 3. Lookup membership by ID (for non-login renewal)
router.get('/memberships/lookup/:membershipId', lookupMembership);

// 4. Enroll new subscription
router.post('/subscriptions/enroll', enrollSubscription);

// 5. Renew or extend membership
router.post('/memberships/renew', renewMembership);

// Role checking helper middleware
function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.admin || !roles.includes(req.admin.role?.toLowerCase())) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: This action requires one of the following roles: ${roles.join(', ')}`,
      });
    }
    next();
  };
}

// ================= ADMIN ENDPOINTS =================
// Payment settings
router.put('/admin/payment-settings', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), updatePaymentSettings);

// Orders / Approvals
router.get('/admin/subscription-orders', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), getAdminSubscriptionOrders);
router.put('/admin/subscription-orders/:orderId/review', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), reviewSubscriptionOrder);

// Members directory & XLSX formatter / importer
router.get('/admin/members', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), getAdminMembers);
router.get('/admin/members/import/schema', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), getImportSchema);
router.post('/admin/members/import/template', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), downloadImportTemplate);
router.post('/admin/members/import/inspect', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), upload.single('file'), inspectImportFile);
router.post('/admin/members/import/preview', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), previewImportMembers);
router.post('/admin/members/import/format-xlsx', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), formatImportXlsx);
router.post('/admin/members/import/execute', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), executeImportMembers);
router.put('/admin/members/:id/status', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), updateMemberStatus);
router.put('/admin/memberships/:membershipId/status', adminAuth, requireRoles('superadmin', 'admin', 'receptionist'), updateMembershipStatus);

module.exports = router;
