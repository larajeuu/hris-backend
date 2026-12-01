const router = require('express').Router();
const requestsController = require('../controllers/requests.controller');
const authenticate = require('../middlewares/authenticate');

router.get('/', authenticate, requestsController.getRequests);
router.post('/', authenticate, requestsController.createRequest);

router.get('/:id', authenticate, requestsController.getRequestDetail);
router.post('/:id/cancel', authenticate, requestsController.cancelRequest);
router.post('/:id/approve', authenticate, requestsController.approveRequest);
router.post('/:id/reject', authenticate, requestsController.rejectRequest);

module.exports = router;