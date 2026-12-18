import { Router } from 'express';
import {
  approveBookingHandler,
  assignBookingHandler,
  cancelBookingHandler,
  confirmDeliveryHandler,
  createBookingHandler,
  dispatchBookingHandler,
  getBookingByIdHandler,
  getBookingHistoryHandler,
  getBookingsHandler,
  rejectBookingHandler,
  updateBookingHandler,
} from '../controllers/booking.controller.js';
import { ROLES } from '../constants/roles.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { authorizeRoles } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  approveBookingSchema,
  assignBookingSchema,
  bookingIdParamSchema,
  cancelBookingSchema,
  confirmDeliverySchema,
  createBookingSchema,
  dispatchBookingSchema,
  listBookingsQuerySchema,
  rejectBookingSchema,
  updateBookingSchema,
} from '../validations/booking.validation.js';

const router = Router();

router.use(authenticate);

// Booking creation & role-scoped listing/details
router.post(
  '/',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(createBookingSchema),
  createBookingHandler
);
router.get('/', validate(listBookingsQuerySchema), getBookingsHandler);
router.get('/:id', validate(bookingIdParamSchema), getBookingByIdHandler);
router.patch(
  '/:id',
  authorizeRoles(ROLES.CITIZEN, ROLES.ADMIN),
  validate(updateBookingSchema),
  updateBookingHandler
);

// Approval, rejection, allocation & assignment (Locality Head / Admin)
router.post(
  '/:id/approve',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(approveBookingSchema),
  approveBookingHandler
);
router.post(
  '/:id/reject',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(rejectBookingSchema),
  rejectBookingHandler
);
router.post(
  '/:id/assign',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD),
  validate(assignBookingSchema),
  assignBookingHandler
);

// Dispatch & Ground Team delivery confirmation
router.post(
  '/:id/dispatch',
  authorizeRoles(ROLES.ADMIN, ROLES.LOCALITY_HEAD, ROLES.GROUND_TEAM),
  validate(dispatchBookingSchema),
  dispatchBookingHandler
);
router.post(
  '/:id/delivery',
  authorizeRoles(ROLES.GROUND_TEAM),
  validate(confirmDeliverySchema),
  confirmDeliveryHandler
);

// Cancellation & booking history
router.post(
  '/:id/cancel',
  authorizeRoles(ROLES.CITIZEN, ROLES.LOCALITY_HEAD, ROLES.ADMIN),
  validate(cancelBookingSchema),
  cancelBookingHandler
);
router.get('/:id/history', validate(bookingIdParamSchema), getBookingHistoryHandler);

export default router;
