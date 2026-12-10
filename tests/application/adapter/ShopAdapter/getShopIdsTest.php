<?php

namespace PayPlug\tests\application\adapter\ShopAdapter;

use PayPlug\src\application\adapter\ShopAdapter;
use PHPUnit\Framework\TestCase;

/**
 * Each test runs in its own process: the \Shop alias mock must not leak into the rest of the suite.
 *
 * @group unit
 * @group adapter
 */
class getShopIdsTest extends TestCase
{
    public function tearDown(): void
    {
        \Mockery::close();
    }

    /**
     * @runInSeparateProcess
     * @preserveGlobalState disabled
     */
    public function testReturnsTheShopGroupOfEveryActiveShopKeyedByShop()
    {
        $shop = \Mockery::mock('alias:\Shop');
        $shop->shouldReceive('getShops')
            ->once()
            ->with(true)
            ->andReturn([
                1 => ['id_shop' => '1', 'id_shop_group' => '1', 'name' => 'Main'],
                4 => ['id_shop' => '4', 'id_shop_group' => '2', 'name' => 'Outlet'],
            ]);

        $this->assertSame([1 => 1, 4 => 2], (new ShopAdapter())->getShopIds());
    }

    /**
     * @runInSeparateProcess
     * @preserveGlobalState disabled
     */
    public function testReturnsAnEmptyListWithoutActiveShop()
    {
        $shop = \Mockery::mock('alias:\Shop');
        $shop->shouldReceive('getShops')->once()->with(true)->andReturn([]);

        $this->assertSame([], (new ShopAdapter())->getShopIds());
    }
}
