import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { MessageStatsResponseDto, OverviewStatsResponseDto, SessionStatsResponseDto } from './dto/stats-response.dto';
import { StatsService } from './stats.service';
import { StatsQueryDto } from './dto/stats-query.dto';
import { RequireRole, RequireUnscopedKey, PlatformRoute, CurrentApiKey } from '../auth/decorators/auth.decorators';
import { ApiKey, ApiKeyRole } from '../auth/entities/api-key.entity';
import { isContentDenied } from '../../common/security/privacy-mode';

/**
 * Privacy mode: counts are platform data, but `topChats` names who the account talks to (chat id and
 * contact name), so a platform key gets the aggregate without it. Returns a copy: the service memoizes
 * its results, and the cached object is shared with session-scoped callers.
 */
function withoutTopChats<T extends { topChats: unknown[] }>(stats: T, apiKey?: ApiKey): T {
  return apiKey && isContentDenied(apiKey) ? { ...stats, topChats: [] } : stats;
}

@ApiTags('statistics')
@Controller('stats')
@PlatformRoute()
export class StatsController {
  constructor(private readonly statsService: StatsService) {}

  // Global, cross-session aggregates with no scope param. The ADMIN role gate alone does not keep a
  // session-restricted key out — role and session scope are independent — so these also require an
  // unrestricted key. (Per-session stats below stays scope-gated by its :sessionId route param.)
  @Get('overview')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Get overall statistics' })
  @ApiResponse({
    status: 200,
    description: 'Cross-session aggregate statistics (sessions, messages, etc.).',
    type: OverviewStatsResponseDto,
  })
  async getOverview() {
    return this.statsService.getOverview();
  }

  @Get('messages')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  @ApiOperation({ summary: 'Get message statistics with time series' })
  @ApiResponse({
    status: 200,
    description: 'Message statistics with a time series for the requested period.',
    type: MessageStatsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'A query value is invalid, or the query carries a field the DTO does not declare.',
  })
  async getMessageStats(@Query() query: StatsQueryDto, @CurrentApiKey() apiKey?: ApiKey) {
    return withoutTopChats(await this.statsService.getMessageStats(query.period || '24h'), apiKey);
  }

  @Get('sessions/:sessionId')
  @ApiOperation({ summary: 'Get statistics for a specific session' })
  @ApiResponse({
    status: 200,
    description: 'Per-session statistics for the requested session.',
    type: SessionStatsResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found' })
  async getSessionStats(@Param('sessionId') sessionId: string, @CurrentApiKey() apiKey?: ApiKey) {
    return withoutTopChats(await this.statsService.getSessionStats(sessionId), apiKey);
  }
}
