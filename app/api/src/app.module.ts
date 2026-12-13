import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AiController, AiService } from './ai';
import { AiAgentController, AiAgentService } from './aiagent';
import { AsteriskService } from './asterisk/asterisk.service';
import { AuthController, AuthGuard } from './auth';
import { Bus } from './bus';
import { CallsController, CallsService, HooksController } from './calls';
import { ConfigController, ConfigStore } from './config';
import { LiveGateway } from './gateway';
import { MediaController } from './media';
import { CrmController, PatientCardController, PatientsService } from './patients';
import { LiveCallsService } from './livecalls';
import { SystemController, SystemService } from './system';
import { UsageController, UsageService } from './usage';
import { UsersController } from './users';
import { CallReportsController } from './callreports';
import { SmsController, SmsService } from './sms';
import { ReferralsController } from './referrals';
import { PrismaService } from './prisma.service';
import { ReportsController } from './reports';
import { OpsReportController } from './opsreport';
import { OpConnController } from './opconn';
import { WebhookController, WebhookService } from './webhook';
import { BackupController, BackupService } from './backups';
import { TenantsController, TenantsService } from './tenants';
import { BillingController, BillingService } from './billing';
import { CallEventsService } from './callevents';
import { BookingCallsController, BookingController, BookingReportController, BookingService, BookingSurveysController } from './booking';
import { LocalVoipController } from './booking-local-voip';
import { ShsmsActivationController, ShsmsActivationService } from './shsms-activation';

@Module({
  controllers: [AuthController, CallsController, HooksController, ConfigController, MediaController, ReportsController, OpsReportController, OpConnController, WebhookController, BackupController, AiController, CrmController, AiAgentController, SystemController, UsageController, UsersController, CallReportsController, PatientCardController, SmsController, ReferralsController, BookingController, BookingCallsController, BookingReportController, BookingSurveysController, LocalVoipController, BillingController, TenantsController, ShsmsActivationController],
  providers: [PrismaService, Bus, SmsService, AsteriskService, ConfigStore, CallsService, PatientsService, AiService, AiAgentService, LiveCallsService, SystemService, UsageService, WebhookService, BackupService, BookingService, BillingService, TenantsService, ShsmsActivationService, CallEventsService, LiveGateway, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
