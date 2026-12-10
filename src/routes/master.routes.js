const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const master = require('../services/master.service');

router.get('/', authenticate, async (req, res) => {
  res.json({ data: await master.getMaster() });
});

router.put('/', authenticate, authorize('hr'), async (req, res) => {
  res.json({ data: await master.updateMaster(req.body || {}) });
});

module.exports = router;