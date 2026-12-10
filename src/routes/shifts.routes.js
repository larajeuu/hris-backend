const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const shifts = require('../services/shifts.service');

router.use(authenticate, authorize('hr'));

router.post('/', async (req, res) => {
  res.status(201).json({ data: await shifts.create(req.body || {}) });
});
router.put('/:id', async (req, res) => {
  res.json({ data: await shifts.update(req.params.id, req.body || {}) });
});
router.delete('/:id', async (req, res) => {
  await shifts.remove(req.params.id);
  res.status(204).end();
});

module.exports = router;