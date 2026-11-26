import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import coursesRouter from "./courses";
import enrollmentRouter from "./enrollment";
import attendanceRouter from "./attendance";
import usersRouter from "./users";
import notificationsRouter from "./notifications";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(coursesRouter);
router.use(enrollmentRouter);
router.use(attendanceRouter);
router.use(usersRouter);
router.use(notificationsRouter);

export default router;
