
const router = require('express').Router();
const requestsController = require('../controllers/requests.controller');
const authenticate = require('../middlewares/authenticate');

router.post('/', authenticate, requestsController.createRequest);
router.get('/', authenticate, requestsController.getRequests);

module.exports = router;
