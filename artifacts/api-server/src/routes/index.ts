import { Router, type IRouter } from "express";
import healthRouter from "./health";
import pushRouter from "./push";
import photosRouter from "./photos";
import boothsRouter from "./booths";
import qrCodesRouter from "./qr-codes";
import mapCalibrateRouter from "./map-calibrate";
import adminRouter from "./admin";
import votingRouter from "./voting";
import conferencesRouter from "./conferences";
import communityRouter from "./community";
import sessionRatingsRouter from "./session-ratings";
import hostDiagnosticsRouter from "./host-diagnostics";
import registrantsRouter from "./registrants";
import attendeeRouter from "./attendee";
import exhibitorsRouter from "./exhibitors";
import retentionRouter from "./retention";

const router: IRouter = Router();

router.use(healthRouter);
router.use(conferencesRouter);
router.use(pushRouter);
router.use(photosRouter);
router.use(communityRouter);
router.use(sessionRatingsRouter);
router.use(registrantsRouter);
router.use(attendeeRouter);
router.use(exhibitorsRouter);
router.use(retentionRouter);
router.use(boothsRouter);
router.use(qrCodesRouter);
router.use(mapCalibrateRouter);
router.use(adminRouter);
router.use(votingRouter);
router.use(hostDiagnosticsRouter);

export default router;
