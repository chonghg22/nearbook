import { Module } from '@nestjs/common'
import { LibrariesController } from './libraries.controller'
import { LibrariesService } from './libraries.service'
import { LibraryPopularService } from './library-popular.service'
import { JeongbonaruModule } from '../jeongbonaru/jeongbonaru.module'
import { HomeCurationsModule } from '../home-curations/home-curations.module'

@Module({
  imports: [JeongbonaruModule, HomeCurationsModule],
  controllers: [LibrariesController],
  providers: [LibrariesService, LibraryPopularService],
  exports: [LibrariesService],
})
export class LibrariesModule {}
