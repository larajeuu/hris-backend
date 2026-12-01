const router = require('express').Router();
const requestsController = require('../controllers/requests.controller');
const authenticate = require('../middlewares/authenticate');

router.get('/count', authenticate, requestsController.getApprovalsCount);
router.get('/', authenticate, requestsController.getApprovals);

module.exports = router;