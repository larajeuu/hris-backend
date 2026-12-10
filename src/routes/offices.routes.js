const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const offices = require('../services/offices.service');

router.use(authenticate, authorize('hr'));

router.get('/', async (req, res) => res.json({ data: await offices.list() }));
router.post('/', async (req, res) => res.status(201).json({ data: await offices.create(req.body || {}) }));
router.put('/:id', async (req, res) => res.json({ data: await offices.update(req.params.id, req.body || {}) }));
router.delete('/:id', async (req, res) => {
  await offices.remove(req.params.id);
  res.status(204).end();
});

module.exports = router;