declare module 'lunar-javascript' {
  export class Solar {
    constructor(year: number, month: number, day: number, hour?: number, minute?: number, second?: number);
    static fromDate(date: Date): Solar;
    getYear(): number;
    getMonth(): number;
    getDay(): number;
    getWeek(): number;
    getWeekInChinese(): string;
    getXingZuo(): string;
    getFestivals(): string[];
    getOtherFestivals(): string[];
    getLunar(): Lunar;
    next(days: number): Solar;
  }

  export class Lunar {
    getYear(): number;
    getMonth(): number;
    getDay(): number;
    getYearInGanZhiExact(): string;
    getYearShengXiao(): string;
    getMonthInChinese(): string;
    getDayInChinese(): string;
    getMonthInGanZhiExact(): string;
    getDayInGanZhiExact(): string;
    getJieQi(): string;
    getFestivals(): string[];
    getOtherFestivals(): string[];
    getDayYi(): string[];
    getDayJi(): string[];
    getYueXiang(): string;
    getWuHou(): string;
    getDayPositionXiDesc(): string;
    getDayPositionYangGuiDesc(): string;
    getDayPositionYinGuiDesc(): string;
    getPengZuGan(): string;
    getPengZuZhi(): string;
    getDayChongDesc(): string;
    getDaySha(): string;
    getDayNaYin(): string;
  }
}
