const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const handleUpload = require('../middlewares/upload.middleware');
const employees = require('../services/employees.service');
const documents = require('../services/documents.service');

router.use(authenticate, authorize('hr'));

router.get('/', async (req, res) => {
  res.json({ data: await employees.list() });
});

router.post('/', async (req, res) => {
  const { employee, initial_password } = await employees.create(req.body || {});
  res.status(201).json({ message: 'Karyawan berhasil ditambahkan', data: employee, initial_password });
});

router.patch('/:id', async (req, res) => {
  res.json({ data: await employees.update(req.params.id, req.body || {}) });
});

router.patch('/:id/active', async (req, res) => {
  res.json({ data: await employees.setActive(req.params.id, req.body && req.body.active !== false, req.user) });
});

router.post('/:id/reset-password', async (req, res) => {
  res.json(await employees.resetPassword(req.params.id));
});

router.delete('/:id', async (req, res) => {
  await employees.remove(req.params.id, req.user);
  res.status(204).end();
});

// multipart: field file + kind (slip|kontrak) + label + period
router.post('/:id/documents', handleUpload, async (req, res) => {
  res.status(201).json({ data: await documents.addDocument(req.params.id, req.user, req.file, req.body) });
});

router.delete('/:id/documents/:docId', async (req, res) => {
  await documents.deleteDocument(req.params.id, req.params.docId);
  res.status(204).end();
});

module.exports = router;