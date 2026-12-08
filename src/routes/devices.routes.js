
const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const deviceController = require('../controllers/device.controller');

router.use(authenticate);
router.post('/', deviceController.register);

module.exports = router;
