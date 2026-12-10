const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const documents = require('../services/documents.service');

// Tautan sementara untuk membuka berkas (dipakai Linking.openURL di aplikasi)
router.get('/:id/link', authenticate, async (req, res) => {
  const proto = String(req.get('x-forwarded-proto') || req.protocol).split(',')[0];
  const baseUrl = `${proto}://${req.get('host')}/v1`;
  res.json(await documents.createLink(req.user, req.params.id, baseUrl));
});

// Tanpa Authorization header: keabsahan dicek dari token pendek di query
router.get('/:id/file', async (req, res) => {
  await documents.openFile(req.params.id, req.query.token, res);
});

module.exports = router;