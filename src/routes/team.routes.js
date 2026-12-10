const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const team = require('../services/team.service');

router.get('/', authenticate, async (req, res) => {
  res.json({ data: await team.list(req.user) });
});

router.get('/:id', authenticate, async (req, res) => {
  res.json({ data: await team.detail(req.user, req.params.id) });
});

module.exports = router;